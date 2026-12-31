import { expect, test, vi } from 'vitest';
import type { Commits, Fact, RepoSync, WaitStore } from '../data/waits';
import { API, type GitHubFetch } from './projects';
import { syncWaits } from './waits';

/** A store that ignores a fact it already has, as the table does. */
function memory() {
  const facts = new Map<string, Fact>();
  const syncs = new Map<number, RepoSync>();
  const commits = new Map<string, Commits>();
  const store: WaitStore = {
    async save(batch) {
      for (const fact of batch.facts) {
        const id = `${fact.repoId} ${fact.number} ${fact.source} ${fact.githubId}`;
        if (!facts.has(id)) facts.set(id, fact);
      }
      for (const list of batch.commits) commits.set(`${list.number} ${list.shas.at(-1)}`, list);
      for (const sync of batch.syncs) syncs.set(sync.repoId, { ...sync });
    },
    readSyncs: async () => [...syncs.values()],
    readOpen: async () => [],
    readSince: async () => [],
  };
  const read = () => [...facts.values()];
  // The pull requests of the fake GitHub add their own 'opened' fact: most tests look at the others.
  return {
    store,
    syncs,
    commits,
    facts: () => read().filter(({ source }) => source !== 'pull'),
    pulls: () => read().filter(({ source }) => source === 'pull'),
  };
}

const day = '2026-12-29T';
const status = (id: number, time: string, description: string, login = 'github-actions[bot]') => ({
  id,
  context: 'gate',
  state: 'pending',
  description,
  created_at: `${day}${time}Z`,
  creator: { login },
});
const review = (id: number, time: string, sha: string, login = 'owner') => ({
  id,
  state: 'APPROVED',
  commit_id: sha,
  submitted_at: `${day}${time}Z`,
  user: { login },
});

type Listed = { number: number; updatedAt?: string; closedAt?: string | null; mergedAt?: string | null; gate?: string };
const list = (nodes: unknown[], endCursor: string | null = null) => ({
  pageInfo: { hasNextPage: endCursor !== null, endCursor },
  nodes,
});
const pullNode = ({ number, updatedAt = `${day}19:00:00Z`, closedAt = null, mergedAt = null, gate }: Listed) => ({
  number,
  createdAt: `${day}19:00:00Z`,
  updatedAt,
  closedAt,
  mergedAt,
  commits: { nodes: [{ commit: { status: gate ? { context: { createdAt: gate } } : null } }] },
});
/** The answer of the query of the repositories and their pull requests. */
function index(repositories: { name: string; pulls: Listed[] }[]) {
  const nodes = repositories.map(({ name, pulls }, i) => ({
    id: `node-${name}`,
    databaseId: name === 'one' && repositories.length === 1 ? 7 : i,
    name,
    nameWithOwner: `owner/${name}`,
    url: `https://github.com/owner/${name}`,
    isArchived: false,
    owner: { login: 'owner' },
    repositoryTopics: { nodes: [{ topic: { name: 'agent-team' } }] },
    open: list(pulls.filter((pull) => !pull.closedAt).map(pullNode)),
    recent: list(pulls.map(pullNode)),
  }));
  return Response.json({ data: { viewer: { repositories: list(nodes) } } });
}

/** A GitHub with one repository and `count` open pull requests of `commits` commits each, or those `listed`. */
function github(count: number, commits: number, pages: Record<string, unknown> = {}, listed?: Listed[]) {
  const pulls = listed ?? Array.from({ length: count }, (_, i) => ({ number: i + 1 }));
  return vi.fn<GitHubFetch>(async (url) => {
    const path = url.slice(API.length).split('?')[0] as string;
    if (path in pages) return Response.json(pages[path]);
    if (path === '/graphql') return index([{ name: 'one', pulls }]);
    const of = path.match(/pulls\/(\d+)\/commits$/)?.[1];
    return Response.json(of ? Array.from({ length: commits }, (_, i) => ({ sha: `${of}-${i}` })) : []);
  });
}

/** The requests made for the details of pull requests. */
const details = (get: ReturnType<typeof github>) => get.mock.calls.filter(([url]) => !url.endsWith('/graphql')).length;

const NOW = Date.parse('2026-12-29T22:00:00Z');

test('reads a long first history in calls of 10 pull request details, missing nothing, then stops', async () => {
  const pages: Record<string, unknown> = {};
  for (let pull = 1; pull <= 12; pull++)
    for (let commit = 0; commit < 50; commit++)
      pages[`/repos/owner/one/commits/${pull}-${commit}/statuses`] = [status(pull * 100 + commit, '20:00:00', 'x')];
  const get = github(12, 50, pages);
  const { store, syncs, facts } = memory();
  let calls = 0;
  let more = true;
  while (more) {
    const before = details(get);
    ({ more } = await syncWaits('key', get, store, NOW + calls++));
    expect(details(get) - before).toBeLessThanOrEqual(10);
    expect(calls).toBeLessThan(150);
  }
  expect(facts()).toHaveLength(600);
  expect(syncs.get(7)).toMatchObject({ completedAt: NOW, startedAt: null });
});

test("stores the gate's statuses and the owner's reviews only, and never replaces one", async () => {
  const pages = {
    '/repos/owner/one/pulls/1/reviews': [review(1, '21:11:00', '1-0'), review(2, '21:12:00', '1-0', 'someone')],
    '/repos/owner/one/commits/1-0/statuses': [
      status(3, '21:08:00', 'Waiting for the approval of owner: reserved files'),
      status(4, '21:09:00', 'Waiting for the approval of owner', 'someone'),
    ],
  };
  const { store, facts } = memory();
  await syncWaits('key', github(1, 1, pages), store, NOW);
  expect(facts().map(({ source, githubId, kind }) => [source, githubId, kind])).toEqual([
    ['review', 1, 'approved'],
    ['status', 3, 'waiting'],
  ]);
  // GitHub has since deleted the status: what was stored stays.
  await syncWaits('key', github(1, 1), store, NOW + 600_000);
  expect(facts()).toHaveLength(2);
});

test('keeps the openings and closings, and every status of the listed commits, without judging them', async () => {
  const at = `${day}21:00:00Z`;
  const merged = { number: 1, updatedAt: at, closedAt: at, mergedAt: at };
  const pages = {
    '/repos/owner/one/commits/1-0/statuses': [status(1, '19:00:00', 'Checking'), status(2, '21:30:00', 'Checking')],
  };
  const { store, facts, pulls } = memory();
  await syncWaits('key', github(0, 1, pages, [merged]), store, NOW);
  expect(pulls().map(({ kind, at }) => [kind, at])).toEqual([
    ['opened', Date.parse(`${day}19:00:00Z`)],
    ['merged', Date.parse(at)],
  ]);
  expect(facts().map(({ githubId }) => githubId)).toEqual([1, 2]);
});

test('keeps the order of the commits, and tells the current list after a push back', async () => {
  const list = (...shas: string[]) => ({ '/repos/owner/one/pulls/1/commits': shas.map((sha) => ({ sha })) });
  const { store, commits } = memory();
  const latest = () => [...commits.values()].sort((a, b) => b.seenAt - a.seenAt)[0]?.shas;
  const pushed = (time: string, ...shas: string[]) =>
    github(1, 0, list(...shas), [{ number: 1, updatedAt: `${day}${time}Z` }]);
  await syncWaits('key', pushed('19:00:00', 'a'), store, NOW);
  await syncWaits('key', pushed('22:09:00', 'a', 'b'), store, NOW + 600_000);
  expect(latest()).toEqual(['a', 'b']);
  await syncWaits('key', pushed('22:19:00', 'a'), store, NOW + 1_200_000);
  expect(latest()).toEqual(['a']);
  expect(commits.size).toBe(2);
});

test('reads the other repositories when GitHub refuses one, then says so', async () => {
  const repositories = ['refused', 'one'].map((name) => ({ name, pulls: [{ number: 1 }] }));
  const get: GitHubFetch = async (url) => {
    if (url.includes('owner/refused')) return new Response(null, { status: 403 });
    return url.endsWith('/graphql') ? index(repositories) : Response.json([]);
  };
  const { store, syncs } = memory();
  expect(await syncWaits('key', get, store, NOW)).toMatchObject({ more: false, refused: true });
  expect(syncs.get(0)).toMatchObject({ completedAt: null, refusedAt: NOW });
  expect(syncs.get(1)).toMatchObject({ completedAt: NOW, refusedAt: null });
});

test('stores when an open pull request was closed, opened again or force pushed', async () => {
  const event = (id: number, name: string) => ({ id, event: name, created_at: `${day}20:0${id}:00Z` });
  const pages = {
    '/repos/owner/one/issues/1/events': [
      event(1, 'closed'),
      event(2, 'reopened'),
      event(3, 'head_ref_force_pushed'),
      event(4, 'assigned'),
    ],
  };
  const { store, pulls } = memory();
  await syncWaits('key', github(1, 0, pages), store, NOW);
  expect(pulls().map(({ kind }) => kind)).toEqual(['opened', 'closed', 'reopened', 'force_pushed']);
});

test('does not let refused repositories use up every call', async () => {
  const names = [...Array.from({ length: 45 }, (_, i) => `refused${i}`), 'one'];
  const repositories = names.map((name) => ({ name, pulls: [{ number: 1 }] }));
  const get: GitHubFetch = async (url) => {
    if (url.includes('owner/refused')) return new Response(null, { status: 403 });
    return url.endsWith('/graphql') ? index(repositories) : Response.json([]);
  };
  const { store, syncs } = memory();
  let answer = await syncWaits('key', get, store, NOW);
  expect(answer.more).toBe(true);
  for (let call = 1; answer.more && call < 8; call++) answer = await syncWaits('key', get, store, NOW + call);
  expect(answer).toMatchObject({ more: false, refused: true });
  expect(syncs.get(45)).toMatchObject({ completedAt: expect.any(Number) });
});

test('stores that a pull request now merged had been opened again since it was read closed', async () => {
  const closed = (at: string, merged: boolean) => [
    { number: 1, updatedAt: at, closedAt: at, mergedAt: merged ? at : null },
  ];
  const event = (id: number, name: string) => ({ id, event: name, created_at: `${day}20:0${id}:00Z` });
  const events = { '/repos/owner/one/issues/1/events': [event(1, 'closed'), event(2, 'reopened')] };
  const { store, pulls } = memory();
  await syncWaits('key', github(0, 0, {}, closed(`${day}20:01:00Z`, false)), store, NOW);
  await syncWaits('key', github(0, 0, events, closed(`${day}22:09:00Z`, true)), store, NOW + 600_000);
  expect(pulls().map(({ kind }) => kind)).toContain('reopened');
});

test('asks nothing about a pull request when nothing was said since the last reading', async () => {
  const get = github(3, 2);
  const { store, syncs } = memory();
  for (let call = 0; call < 3; call++) await syncWaits('key', get, store, NOW + call);
  const before = get.mock.calls.length;
  expect(await syncWaits('key', get, store, NOW + 600_000)).toMatchObject({ more: false });
  expect(get.mock.calls.slice(before).map(([url]) => url)).toEqual([`${API}/graphql`]);
  expect(syncs.get(7)).toMatchObject({ completedAt: NOW + 600_000 });
});

test('reads a pull request again when the gate has a new status on it, which does not update it', async () => {
  const { store, facts } = memory();
  await syncWaits('key', github(2, 1), store, NOW);
  const pages = { '/repos/owner/one/commits/2-0/statuses': [status(5, '22:08:00', 'Waiting for the approval')] };
  const get = github(0, 1, pages, [{ number: 1 }, { number: 2, gate: `${day}22:08:00Z` }]);
  await syncWaits('key', get, store, NOW + 600_000);
  expect(facts().map(({ githubId, kind }) => [githubId, kind])).toEqual([[5, 'waiting']]);
  expect(get.mock.calls.filter(([url]) => url.includes('/pulls/1/'))).toEqual([]);
});

test('reads every open pull request when GitHub leaves something out of the list', async () => {
  const { store } = memory();
  await syncWaits('key', github(1, 0), store, NOW);
  const get = github(1, 0);
  const whole = get.getMockImplementation() as GitHubFetch;
  get.mockImplementation(async (url, init) => {
    const response = await whole(url, init);
    if (!url.endsWith('/graphql')) return response;
    return Response.json({ ...((await response.json()) as object), errors: [{ type: 'FORBIDDEN' }] });
  });
  await syncWaits('key', get, store, NOW + 600_000);
  expect(details(get)).toBe(3);
});

test('follows the pages of a long list of pull requests, and stops at what was already read', async () => {
  const { store } = memory();
  await syncWaits('key', github(0, 0), store, NOW);
  const fresh = pullNode({ number: 2, updatedAt: `${day}22:09:00Z` });
  const old = pullNode({ number: 1 });
  const asked: unknown[] = [];
  const get: GitHubFetch = async (url, { body }) => {
    if (!url.endsWith('/graphql')) return Response.json([]);
    const { query, variables } = JSON.parse(body as string);
    if (query.startsWith('query MorePulls')) {
      asked.push(variables.after);
      return Response.json({ data: { node: { pulls: list([old], 'third') } } });
    }
    const answer = (await index([{ name: 'one', pulls: [] }]).json()) as {
      data: { viewer: { repositories: { nodes: object[] } } };
    };
    Object.assign(answer.data.viewer.repositories.nodes[0] as object, { recent: list([fresh], 'second') });
    return Response.json(answer);
  };
  await syncWaits('key', get, store, NOW + 600_000);
  expect(asked).toEqual(['second']);
});

test('reads a pull request when GitHub leaves something out of a following page of the list', async () => {
  const { store } = memory();
  await syncWaits('key', github(0, 0), store, NOW);
  const asked: string[] = [];
  const get: GitHubFetch = async (url, { body }) => {
    if (!url.endsWith('/graphql')) {
      asked.push(url);
      return Response.json([]);
    }
    if (JSON.parse(body as string).query.startsWith('query MorePulls'))
      return Response.json({ data: { node: { pulls: list([pullNode({ number: 1 })]) } }, errors: [{}] });
    const answer = (await index([{ name: 'one', pulls: [] }]).json()) as {
      data: { viewer: { repositories: { nodes: object[] } } };
    };
    Object.assign(answer.data.viewer.repositories.nodes[0] as object, { open: list([], 'second') });
    return Response.json(answer);
  };
  await syncWaits('key', get, store, NOW + 600_000);
  expect(asked.filter((url) => url.includes('/pulls/1/'))).not.toEqual([]);
});
