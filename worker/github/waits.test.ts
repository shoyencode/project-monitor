import { expect, test, vi } from 'vitest';
import type { Fact, RepoSync, WaitStore } from '../data/waits';
import { API, type GitHubFetch } from './projects';
import { waits } from './wait-rule';
import { syncWaits } from './waits';

/** A store that ignores a fact it already has, as the table does. */
function memory() {
  const facts = new Map<string, Fact>();
  const syncs = new Map<number, RepoSync>();
  const store: WaitStore = {
    async saveFacts(added) {
      for (const fact of added) {
        const id = `${fact.repoId} ${fact.number} ${fact.source} ${fact.githubId}`;
        if (!facts.has(id)) facts.set(id, fact);
      }
    },
    readSyncs: async () => [...syncs.values()],
    saveSync: async (sync) => void syncs.set(sync.repoId, { ...sync }),
  };
  return { store, syncs, facts: () => [...facts.values()] };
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
  const repository = { id: 7, full_name: 'owner/one', owner: { login: 'owner' } };
  const pulls = Array.from({ length: count }, (_, i) => ({ number: i + 1, updated_at: day, closed_at: null }));
  return vi.fn<GitHubFetch>(async (url) => {
    const path = url.slice(API.length).split('?')[0] as string;
    if (path === '/user/repos') return Response.json([repository]);
    if (path === '/repos/owner/one/issues') return Response.json(pulls.map((p) => ({ ...p, pull_request: {} })));
    if (path === '/repos/owner/one/pulls') return Response.json(pulls);
    if (path in pages) return Response.json(pages[path]);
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

const fact = (at: number, kind: Fact['kind'], sha: string | null = 'a'): Fact => {
  const source = kind === 'approved' || kind === 'changes_requested' ? 'review' : sha ? 'status' : 'closed';
  return { repoId: 7, number: 1, source, githubId: at, sha, kind, at };
};

test('counts one wait while the gate asks again, ended by an approval of that commit only', () => {
  const facts = [fact(1, 'waiting'), fact(2, 'checking'), fact(3, 'waiting'), fact(4, 'approved', 'old')];
  expect(waits(facts)).toEqual([{ start: 1, end: null, by: null }]);
  expect(waits([...facts, fact(5, 'approved')])).toEqual([{ start: 1, end: 5, by: 'approved' }]);
  expect(waits([fact(1, 'approved'), fact(2, 'success')])).toEqual([]);
});

test('ends a wait on a failure, requested changes, a new commit or a closing, and counts a new request', () => {
  const facts = [
    ...[fact(1, 'waiting'), fact(2, 'failure'), fact(3, 'waiting'), fact(4, 'changes_requested')],
    ...[fact(5, 'waiting'), fact(6, 'checking', 'b'), fact(7, 'waiting', 'b'), fact(8, 'closed', null)],
  ];
  expect(waits(facts).map(({ start, end, by }) => [start, end, by])).toEqual([
    [1, 2, 'sent-back'],
    [3, 4, 'sent-back'],
    [5, 6, 'new-commit'],
    [7, 8, 'closed'],
  ]);
});

test('ignores what the gate says later about an older commit, which another pull request may hold', () => {
  const facts = [fact(1, 'waiting'), fact(2, 'checking', 'b'), fact(3, 'waiting', 'b'), fact(4, 'success')];
  const ended = { start: 1, end: 2, by: 'new-commit' };
  expect(waits(facts)).toEqual([ended, { start: 3, end: null, by: null }]);
  expect(waits([...facts, fact(5, 'approved', 'b')])).toEqual([ended, { start: 3, end: 5, by: 'approved' }]);
});
