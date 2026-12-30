import { expect, test } from 'vitest';
import type { Fact } from '../data/waits';
import { waitingSince, waitStats, waitsOf } from './wait-rule';

const fact = (at: number, kind: Fact['kind'], sha: string | null = 'a'): Fact => {
  const review = kind === 'approved' || kind === 'changes_requested';
  const pull = ['opened', 'closed', 'merged', 'reopened', 'force_pushed'].includes(kind);
  const source = review ? 'review' : pull ? 'pull' : 'status';
  return { repoId: 7, number: 1, source, githubId: at, sha: source === 'pull' ? null : sha, kind, at };
};
const since = (facts: Fact[], shas = ['a']) => waitingSince({ repoId: 7, number: 1, shas, facts });

test('counts one wait while the gate checks and asks again', () => {
  expect(since([fact(1, 'waiting'), fact(2, 'checking'), fact(3, 'waiting')])).toBe(1);
  expect(since([fact(1, 'checking')])).toBeNull();
});

test('ends on an approval of the waiting commit only, a failure, requested changes or a closing', () => {
  expect(since([fact(1, 'waiting'), fact(2, 'approved', 'other')])).toBe(1);
  for (const end of ['approved', 'failure', 'changes_requested'] as const) {
    expect(since([fact(1, 'waiting'), fact(2, end)])).toBeNull();
    expect(since([fact(1, 'waiting'), fact(2, end), fact(3, 'waiting')])).toBe(3);
  }
  for (const end of ['closed', 'merged'] as const) expect(since([fact(1, 'waiting'), fact(2, end)])).toBeNull();
});

test('stops waiting once a new commit supersedes the waiting one', () => {
  const facts = [fact(1, 'waiting'), fact(2, 'checking', 'b')];
  expect(since(facts, ['a', 'b'])).toBeNull();
  expect(since([...facts, fact(3, 'waiting', 'b')], ['a', 'b'])).toBe(3);
});

// The four faults the reviews of the first attempt found.
test('keeps waiting when an older commit, once the head here, gets a later status for another pull request', () => {
  const facts = [fact(1, 'checking'), fact(2, 'waiting', 'b'), fact(3, 'success'), fact(4, 'waiting')];
  expect(since(facts, ['a', 'b'])).toBe(2);
});

test('keeps waiting when a commit below the head, never the head here, gets a status', () => {
  const facts = [fact(1, 'waiting', 'b'), fact(2, 'checking'), fact(3, 'failure'), fact(4, 'success')];
  expect(since(facts, ['a', 'b'])).toBe(1);
});

test('does not count what the gate said before the pull request was opened', () => {
  expect(since([fact(1, 'waiting'), fact(2, 'opened')])).toBeNull();
});

test('does not count what the gate said while the pull request was closed, once it is opened again', () => {
  const facts = [fact(1, 'opened'), fact(2, 'closed'), fact(3, 'waiting'), fact(4, 'reopened')];
  expect(since(facts)).toBeNull();
  expect(since([...facts, fact(5, 'waiting')])).toBe(5);
});

test('waits again after the branch is pushed back to an earlier commit', () => {
  // The request on 'a' ended when the branch moved on, also if no reading saw where it went.
  const pushed = [fact(1, 'waiting'), fact(2, 'force_pushed')];
  expect(since(pushed)).toBeNull();
  expect(since([...pushed, fact(3, 'checking'), fact(4, 'waiting')])).toBe(4);
});

test('keeps waiting when a commit left by a force push is used elsewhere', () => {
  expect(since([fact(1, 'force_pushed'), fact(2, 'waiting'), fact(3, 'success', 'b')])).toBe(2);
});

const past = (facts: Fact[], shas = ['a'], heads = [shas.at(-1) as string], others: string[] = []) =>
  waitsOf({ repoId: 7, number: 1, shas, heads, others, facts }).map(({ since, until, approved }) => [
    since,
    until,
    approved,
  ]);

test('lists each wait with its end, the one still open without any', () => {
  expect(past([fact(1, 'waiting'), fact(2, 'checking'), fact(3, 'approved'), fact(4, 'waiting')])).toEqual([
    [1, 3, true],
    [4, null, false],
  ]);
  for (const end of ['failure', 'changes_requested', 'closed', 'merged', 'force_pushed'] as const)
    expect(past([fact(1, 'waiting'), fact(2, end)]), end).toEqual([[1, 2, false]]);
  expect(past([fact(1, 'waiting'), fact(2, 'approved', 'other')])).toEqual([[1, null, false]]);
  expect(past([fact(1, 'approved'), fact(2, 'success')])).toEqual([]);
});

test('ends a wait at the first status of a newer commit, not of an older one', () => {
  const next = [fact(1, 'waiting'), fact(2, 'checking', 'b')];
  expect(past(next, ['a', 'b'], ['a', 'b'])).toEqual([[1, 2, false]]);
  expect(past([fact(1, 'waiting', 'b'), fact(2, 'checking')], ['a', 'b'])).toEqual([[1, null, false]]);
});

test('does not count the wait of another pull request on a commit they share', () => {
  const facts = [fact(1, 'waiting'), fact(2, 'failure')];
  expect(past(facts, ['a', 'b'], ['b'], ['a'])).toEqual([]);
  // Also its head once, as the approval or a reading shows.
  expect(past(facts, ['a', 'b'], ['a', 'b'], ['a'])).toEqual([[1, 2, false]]);
});

test('counts the waits that ended in the last 30 days, with their median and longest', () => {
  const day = 24 * 3_600_000;
  const wait = (since: number, until: number | null) => ({ since, until, approved: false });
  const now = 100 * day;
  const waits = [wait(now - 8, now - 7), wait(now - 9, now - 4), wait(now - 9, now - 6), wait(now - 2, null)];
  expect(waitStats(waits, now)).toEqual({ count: 3, median: 3, longest: 5 });
  expect(waitStats([...waits, wait(now - 20, now - 9)], now)).toEqual({ count: 4, median: 4, longest: 11 });
  expect(waitStats([wait(0, now - 31 * day)], now)).toEqual({ count: 0, median: 0, longest: 0 });
});

test('counts in full a wait that started before the 30 days and ended inside them', () => {
  const day = 24 * 3_600_000;
  const wait = { since: 60 * day, until: 75 * day, approved: true };
  expect(waitStats([wait], 100 * day)).toEqual({ count: 1, median: 15 * day, longest: 15 * day });
});

test('keeps waiting when changes are requested on another commit', () => {
  const facts = [fact(1, 'waiting', 'b'), fact(2, 'changes_requested'), fact(3, 'approved', 'b')];
  expect(past(facts, ['a', 'b'], ['a', 'b'])).toEqual([[1, 3, true]]);
  expect(since(facts.slice(0, 2), ['a', 'b'])).toBe(1);
});

test('ends a wait at a newer commit that a force push removed since', () => {
  const facts = [fact(1, 'waiting'), fact(2, 'waiting', 'b'), fact(3, 'force_pushed'), fact(4, 'checking', 'c')];
  expect(past(facts, ['a', 'c'], ['b', 'c'])).toEqual([
    [1, 2, false],
    [2, 3, false],
  ]);
  // A removed commit the gate spoke of before the wait is an older one.
  const older = [fact(1, 'checking', 'x'), fact(2, 'waiting'), fact(3, 'success', 'x')];
  expect(past(older, ['a'], ['x', 'a'])).toEqual([[2, null, false]]);
});

test('keeps the wait of a pull request opened again, asked and merged', () => {
  const facts = ['opened', 'closed', 'reopened', 'waiting', 'approved', 'merged'] as const;
  expect(past(facts.map((kind, i) => fact(i + 1, kind)))).toEqual([[4, 5, true]]);
});

test('ignores a later status of an older commit, also with no wait open or its commit since removed', () => {
  const asked = [fact(1, 'checking', 'x'), fact(2, 'waiting')];
  const approved = [...asked, fact(3, 'approved'), fact(4, 'waiting', 'x'), fact(5, 'merged')];
  expect(past(approved, ['x', 'a'], ['x', 'a'], ['x'])).toEqual([[2, 3, true]]);
  const rebased = [...asked, fact(3, 'checking', 'x'), fact(5, 'force_pushed')];
  expect(past(rebased, ['c'], ['x', 'a', 'c'], ['x'])).toEqual([[2, 5, false]]);
});
