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

/** A GitHub with one repository and `count` open pull requests of `commits` commits each. */
function github(count: number, commits: number, pages: Record<string, unknown> = {}) {
  const repository = { id: 7, full_name: 'owner/one', owner: { login: 'owner' }, topics: ['agent-team'] };
  const pull = { created_at: `${day}19:00:00Z`, updated_at: `${day}19:00:00Z`, closed_at: null };
  const pulls = Array.from({ length: count }, (_, i) => ({ ...pull, number: i + 1 }));
  return vi.fn<GitHubFetch>(async (url) => {
    const path = url.slice(API.length).split('?')[0] as string;
    if (path in pages) return Response.json(pages[path]);
    if (path === '/user/repos') return Response.json([repository]);
    if (path === '/repos/owner/one/issues') return Response.json(pulls.map((p) => ({ ...p, pull_request: {} })));
    if (path === '/repos/owner/one/pulls') return Response.json(pulls);
    const of = path.match(/pulls\/(\d+)\/commits$/)?.[1];
    return Response.json(of ? Array.from({ length: commits }, (_, i) => ({ sha: `${of}-${i}` })) : []);
  });
}

const NOW = Date.parse('2026-12-29T22:00:00Z');

test('reads a long first history in calls of 40 requests, missing nothing, then stops', async () => {
  const pages: Record<string, unknown> = {};
  for (let pull = 1; pull <= 12; pull++)
    for (let commit = 0; commit < 50; commit++)
      pages[`/repos/owner/one/commits/${pull}-${commit}/statuses`] = [status(pull * 100 + commit, '20:00:00', 'x')];
  const get = github(12, 50, pages);
  const { store, syncs, facts } = memory();
  let calls = 0;
  let more = true;
  while (more) {
    const before = get.mock.calls.length;
    ({ more } = await syncWaits('key', get, store, NOW + calls++));
    expect(get.mock.calls.length - before).toBeLessThanOrEqual(40);
    expect(calls).toBeLessThan(40);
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
  const closed = { number: 1, created_at: `${day}20:00:00Z`, updated_at: day, closed_at: `${day}21:00:00Z` };
  const pages = {
    '/repos/owner/one/issues': [{ ...closed, pull_request: { merged_at: closed.closed_at } }],
    '/repos/owner/one/pulls': [],
    '/repos/owner/one/commits/1-0/statuses': [status(1, '19:00:00', 'Checking'), status(2, '21:30:00', 'Checking')],
  };
  const { store, facts, pulls } = memory();
  await syncWaits('key', github(0, 1, pages), store, NOW);
  expect(pulls().map(({ kind, at }) => [kind, at])).toEqual([
    ['opened', Date.parse(closed.created_at)],
    ['merged', Date.parse(closed.closed_at)],
  ]);
  expect(facts().map(({ githubId }) => githubId)).toEqual([1, 2]);
});

test('keeps the order of the commits, and tells the current list after a push back', async () => {
  const list = (...shas: string[]) => ({ '/repos/owner/one/pulls/1/commits': shas.map((sha) => ({ sha })) });
  const { store, commits } = memory();
  const latest = () => [...commits.values()].sort((a, b) => b.seenAt - a.seenAt)[0]?.shas;
  await syncWaits('key', github(1, 0, list('a')), store, NOW);
  await syncWaits('key', github(1, 0, list('a', 'b')), store, NOW + 600_000);
  expect(latest()).toEqual(['a', 'b']);
  await syncWaits('key', github(1, 0, list('a')), store, NOW + 1_200_000);
  expect(latest()).toEqual(['a']);
  expect(commits.size).toBe(2);
});

test('reads the other repositories when GitHub refuses one, then says so', async () => {
  const repositories = ['refused', 'one'].map((name, id) => ({
    id,
    full_name: `owner/${name}`,
    owner: {},
    topics: ['agent-team'],
  }));
  const get: GitHubFetch = async (url) => {
    if (url.includes('owner/refused')) return new Response(null, { status: 403 });
    return Response.json(url.includes('/user/repos') ? repositories : []);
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
  const repositories = names.map((name, id) => ({ id, full_name: `owner/${name}`, owner: {}, topics: ['agent-team'] }));
  const get: GitHubFetch = async (url) => {
    if (url.includes('owner/refused')) return new Response(null, { status: 403 });
    return Response.json(url.includes('/user/repos') ? repositories : []);
  };
  const { store, syncs } = memory();
  let answer = await syncWaits('key', get, store, NOW);
  expect(answer.more).toBe(true);
  for (let call = 1; answer.more && call < 5; call++) answer = await syncWaits('key', get, store, NOW + call);
  expect(answer).toMatchObject({ more: false, refused: true });
  expect(syncs.get(45)).toMatchObject({ completedAt: expect.any(Number) });
});

test('stores that a pull request now merged had been opened again since it was read closed', async () => {
  const pull = { number: 1, created_at: `${day}19:00:00Z`, updated_at: `${day}23:00:00Z` };
  const closed = (at: string, merged: boolean) => ({
    '/repos/owner/one/issues': [{ ...pull, closed_at: at, pull_request: { merged_at: merged ? at : null } }],
    '/repos/owner/one/pulls': [],
  });
  const event = (id: number, name: string) => ({ id, event: name, created_at: `${day}20:0${id}:00Z` });
  const events = { '/repos/owner/one/issues/1/events': [event(1, 'closed'), event(2, 'reopened')] };
  const { store, pulls } = memory();
  await syncWaits('key', github(0, 0, closed(`${day}20:01:00Z`, false)), store, NOW);
  await syncWaits('key', github(0, 0, { ...closed(`${day}21:00:00Z`, true), ...events }), store, NOW + 600_000);
  expect(pulls().map(({ kind }) => kind)).toContain('reopened');
});
