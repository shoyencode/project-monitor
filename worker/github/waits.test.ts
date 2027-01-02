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
      const before = facts.size;
      for (const fact of batch.facts) {
        const id = `${fact.repoId} ${fact.number} ${fact.source} ${fact.githubId}`;
        if (!facts.has(id)) facts.set(id, fact);
      }
      for (const list of batch.commits) commits.set(`${list.number} ${list.shas.at(-1)}`, list);
      for (const sync of batch.syncs) syncs.set(sync.repoId, { ...sync });
      return facts.size - before;
    },
    readSyncs: async () => [...syncs.values()],
    readOpen: async () => [],
    readStale: async () => [],
    saveWaits: async () => {},
    readPast: async () => ({ waits: [], stats: { count: 0, median: 0, longest: 0 } }),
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

const TYPES: Record<string, string> = {
  closed: 'ClosedEvent',
  reopened: 'ReopenedEvent',
  head_ref_force_pushed: 'HeadRefForcePushedEvent',
};

/**
 * The answer of the query of the details of pull requests, made from the same pages as REST would give. A commit has
 * a status of the gate when there is a page of statuses for it.
 */
function detailed(body: string, pages: Record<string, unknown>, commits = 0) {
  const { variables } = JSON.parse(body);
  const data = Array.from({ length: Object.keys(variables).length / 2 }, (_, i) => {
    const base = `/repos/owner/${(variables[`id${i}`] as string).slice('node-'.length)}`;
    const number = variables[`n${i}`] as number;
    const page = <Item>(path: string) => (pages[`${base}/${path}`] ?? []) as Item[];
    const listed = pages[`${base}/pulls/${number}/commits`] as { sha: string }[] | undefined;
    const shas = listed ?? Array.from({ length: commits }, (_, j) => ({ sha: `${number}-${j}` }));
    const pullRequest = {
      timelineItems: {
        nodes: page<{ event: string; created_at: string }>(`issues/${number}/events`).flatMap((each) =>
          TYPES[each.event] ? [{ __typename: TYPES[each.event], createdAt: each.created_at }] : [],
        ),
      },
      reviews: {
        nodes: page<ReturnType<typeof review>>(`pulls/${number}/reviews`).map((each) => ({
          fullDatabaseId: String(each.id),
          state: each.state,
          submittedAt: each.submitted_at,
          author: each.user,
          commit: { oid: each.commit_id },
        })),
      },
      commits: {
        pageInfo: { hasNextPage: false },
        nodes: shas.map(({ sha }) => {
          const spoken = page<{ created_at: string }>(`commits/${sha}/statuses`).map((each) => each.created_at);
          const createdAt = spoken.sort().at(-1);
          return { commit: { oid: sha, status: createdAt ? { context: { createdAt } } : null } };
        }),
      },
    };
    return [`p${i}`, { pullRequest }];
  });
  return Response.json({ data: Object.fromEntries(data) });
}

/** A GitHub with one repository and `count` open pull requests of `commits` commits each, or those `listed`. */
function github(count: number, commits: number, pages: Record<string, unknown> = {}, listed?: Listed[]) {
  const pulls = listed ?? Array.from({ length: count }, (_, i) => ({ number: i + 1 }));
  return vi.fn<GitHubFetch>(async (url, { body }) => {
    const path = url.slice(API.length).split('?')[0] as string;
    if (path in pages) return Response.json(pages[path]);
    if (path !== '/graphql') return Response.json([]);
    return body?.includes('query PullDetails') ? detailed(body, pages, commits) : index([{ name: 'one', pulls }]);
  });
}

/** The requests made for the details of pull requests: those about several of them, then those of statuses. */
const details = (get: ReturnType<typeof github>) =>
  get.mock.calls.filter(([url, { body }]) => !url.endsWith('/graphql') || body?.includes('query PullDetails')).length;

/** The numbers of the pull requests whose details were asked for. */
const askedFor = (get: ReturnType<typeof github>) =>
  get.mock.calls.flatMap(([, { body }]) => {
    if (!body?.includes('query PullDetails')) return [];
    const { variables } = JSON.parse(body) as { variables: Record<string, string | number> };
    return Object.entries(variables).flatMap(([name, value]) => (name.startsWith('n') ? [value] : []));
  });

const NOW = Date.parse('2026-12-29T22:00:00Z');

test('reads a long first history in calls of 7 requests for details, missing nothing, then stops', async () => {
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
    expect(details(get) - before).toBeLessThanOrEqual(7);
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
  const pages = Object.fromEntries(
    repositories.map(({ name }) => [`/repos/owner/${name}/commits/1-0/statuses`, [status(1, '20:00:00', 'Checking')]]),
  );
  const get: GitHubFetch = async (url, { body }) => {
    if (url.includes('owner/refused')) return new Response(null, { status: 403 });
    if (!url.endsWith('/graphql')) return Response.json([]);
    return body?.includes('query PullDetails') ? detailed(body, pages, 1) : index(repositories);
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
  const pages = Object.fromEntries(
    repositories.map(({ name }) => [`/repos/owner/${name}/commits/1-0/statuses`, [status(1, '20:00:00', 'Checking')]]),
  );
  const get: GitHubFetch = async (url, { body }) => {
    if (url.includes('owner/refused')) return new Response(null, { status: 403 });
    if (!url.endsWith('/graphql')) return Response.json([]);
    return body?.includes('query PullDetails') ? detailed(body, pages, 1) : index(repositories);
  };
  const { store, syncs } = memory();
  let answer = await syncWaits('key', get, store, NOW);
  expect(answer.more).toBe(true);
  for (let call = 1; answer.more && call < 20; call++) answer = await syncWaits('key', get, store, NOW + call);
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
  expect(askedFor(get)).toEqual([2]);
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
  expect(askedFor(get)).toEqual([1]);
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
    if (!url.endsWith('/graphql')) return Response.json([]);
    if (body?.includes('query PullDetails')) {
      asked.push(body);
      return detailed(body, {});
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
  expect(asked.map((body) => JSON.parse(body).variables.n0)).toEqual([1]);
});

test('reads the statuses only of the commits that have a new one of the gate', async () => {
  const at = (sha: string, time: string) => ({
    [`/repos/owner/one/commits/${sha}/statuses`]: [status(1, time, 'Checking')],
  });
  const { store } = memory();
  await syncWaits('key', github(1, 3, { ...at('1-0', '20:00:00') }), store, NOW);
  const pages = { ...at('1-0', '20:00:00'), ...at('1-2', '22:08:00') };
  const get = github(0, 3, pages, [{ number: 1, updatedAt: `${day}22:08:00Z` }]);
  await syncWaits('key', get, store, NOW + 600_000);
  const read = get.mock.calls.flatMap(([url]) => url.match(/commits\/([^/]+)\/statuses/)?.[1] ?? []);
  // The head, and any commit with a newer status: here they are the same.
  expect(read).toEqual(['1-2']);
});

test('asks for the details of ten pull requests in one request', async () => {
  const get = github(25, 0);
  const { store } = memory();
  expect(await syncWaits('key', get, store, NOW)).toMatchObject({ more: false });
  expect(details(get)).toBe(3);
  expect(askedFor(get)).toHaveLength(25);
});

test('reads every status when GitHub leaves something out of the details', async () => {
  const { store } = memory();
  await syncWaits('key', github(0, 0), store, NOW);
  const get = github(0, 3, {}, [{ number: 1, updatedAt: `${day}22:08:00Z` }]);
  const whole = get.getMockImplementation() as GitHubFetch;
  get.mockImplementation(async (url, init) => {
    const response = await whole(url, init);
    if (!init.body?.includes('query PullDetails')) return response;
    return Response.json({ ...((await response.json()) as object), errors: [{ type: 'FORBIDDEN' }] });
  });
  await syncWaits('key', get, store, NOW + 600_000);
  const read = get.mock.calls.flatMap(([url]) => url.match(/commits\/([^/]+)\/statuses/)?.[1] ?? []);
  expect(read).toEqual(['1-0', '1-1', '1-2']);
});

test('says that a reading added something only when a fact is new', async () => {
  const { store } = memory();
  expect(await syncWaits('key', github(1, 0), store, NOW)).toMatchObject({ changed: true });
  expect(await syncWaits('key', github(1, 0), store, NOW + 600_000)).toMatchObject({ changed: false });
});

test('always moves forward through pull requests with more commits than one answer holds', async () => {
  const pages: Record<string, unknown> = {};
  for (const number of [1, 2])
    for (let commit = 0; commit < 12; commit++)
      pages[`/repos/owner/one/commits/${number}-${commit}/statuses`] = [status(number * 100 + commit, '20:00:00', 'x')];
  const whole = github(2, 0, pages);
  const get: GitHubFetch = async (url, init) => {
    const listed = url.match(/pulls\/(\d+)\/commits\?per_page=100(&page=(\d))?$/);
    if (listed) {
      // Three pages of four commits, as GitHub would link them.
      const [, number, , page = '1'] = listed;
      const shas = Array.from({ length: 4 }, (_, i) => ({ sha: `${number}-${(Number(page) - 1) * 4 + i}` }));
      const next = `<${API}/repos/owner/one/pulls/${number}/commits?per_page=100&page=${Number(page) + 1}>; rel="next"`;
      return Response.json(shas, { headers: page === '3' ? {} : { link: next } });
    }
    const response = await whole(url, init);
    if (!init.body?.includes('query PullDetails')) return response;
    const answer = (await response.json()) as { data: Record<string, { pullRequest: { commits: object } }> };
    for (const { pullRequest } of Object.values(answer.data))
      Object.assign(pullRequest.commits, { pageInfo: { hasNextPage: true } });
    return Response.json(answer);
  };
  const { store, facts } = memory();
  let calls = 0;
  let more = true;
  while (more) {
    ({ more } = await syncWaits('key', get, store, NOW + calls++));
    expect(calls).toBeLessThan(30);
  }
  expect(facts()).toHaveLength(24);
});

test('reads every page of the statuses of a commit, even as the last request of a call', async () => {
  const pages: Record<string, unknown> = {};
  for (let commit = 0; commit < 7; commit++)
    pages[`/repos/owner/one/commits/1-${commit}/statuses`] = [status(commit + 1, '20:00:00', 'x')];
  const whole = github(1, 7, pages);
  const link = `<${API}/repos/owner/one/commits/1-2/statuses?per_page=100&page=2>; rel="next"`;
  const get: GitHubFetch = async (url, init) => {
    if (url.endsWith('1-2/statuses?per_page=100&page=2')) return Response.json([status(99, '20:01:00', 'x')]);
    if (url.includes('commits/1-2/statuses'))
      return Response.json(pages['/repos/owner/one/commits/1-2/statuses'], { headers: { link } });
    return whole(url, init);
  };
  const { store, facts } = memory();
  let calls = 0;
  let more = true;
  while (more) {
    ({ more } = await syncWaits('key', get, store, NOW + calls++));
    expect(calls).toBeLessThan(10);
  }
  expect(facts().map(({ githubId }) => githubId)).toContain(99);
  expect(facts()).toHaveLength(8);
});

test('keeps a closing and a reopening of the same second', async () => {
  const at = `${day}20:01:00Z`;
  const pages = {
    '/repos/owner/one/issues/1/events': [
      { event: 'closed', created_at: at },
      { event: 'reopened', created_at: at },
      { event: 'head_ref_force_pushed', created_at: at },
    ],
  };
  const { store, pulls } = memory();
  await syncWaits('key', github(1, 0, pages), store, NOW);
  const kept = pulls().filter((fact) => fact.at === Date.parse(at));
  expect(kept.sort((a, b) => a.githubId - b.githubId).map(({ kind }) => kind)).toEqual([
    'closed',
    'reopened',
    'force_pushed',
  ]);
});
