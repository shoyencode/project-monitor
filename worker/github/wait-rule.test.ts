import { expect, test } from 'vitest';
import type { Fact } from '../data/waits';
import { waitingSince } from './wait-rule';

const fact = (at: number, kind: Fact['kind'], sha: string | null = 'a'): Fact => {
  const review = kind === 'approved' || kind === 'changes_requested';
  const source = review ? 'review' : kind === 'opened' || kind === 'closed' || kind === 'merged' ? 'pull' : 'status';
  return { repoId: 7, number: 1, source, githubId: at, sha: source === 'pull' ? null : sha, kind, at };
};
const since = (facts: Fact[], shas = ['a'], heads = [shas.at(-1) as string]) =>
  waitingSince({ repoId: 7, number: 1, shas, heads, facts });

test('counts one wait while the gate checks and asks again', () => {
  expect(since([fact(1, 'waiting'), fact(2, 'checking'), fact(3, 'waiting')])).toBe(1);
  expect(since([fact(1, 'checking')])).toBeNull();
});

test('ends on an approval of the waiting commit only, a failure, requested changes or a closing', () => {
  expect(since([fact(1, 'waiting'), fact(2, 'approved', 'other')])).toBe(1);
  for (const end of ['approved', 'failure', 'changes_requested', 'closed', 'merged'] as const) {
    expect(since([fact(1, 'waiting'), fact(2, end)])).toBeNull();
    expect(since([fact(1, 'waiting'), fact(2, end), fact(3, 'waiting')])).toBe(3);
  }
});

test('stops waiting once a new commit supersedes the waiting one', () => {
  const facts = [fact(1, 'waiting'), fact(2, 'checking', 'b')];
  expect(since(facts, ['a', 'b'], ['a', 'b'])).toBeNull();
  expect(since([...facts, fact(3, 'waiting', 'b')], ['a', 'b'], ['a', 'b'])).toBe(3);
});

// The four faults the reviews of the first attempt found.
test('keeps waiting when an older commit, once the head here, gets a later status for another pull request', () => {
  const facts = [fact(1, 'checking'), fact(2, 'waiting', 'b'), fact(3, 'success'), fact(4, 'waiting')];
  expect(since(facts, ['a', 'b'], ['a', 'b'])).toBe(2);
});

test('keeps waiting when a commit below the head, never the head here, gets a status', () => {
  const facts = [fact(1, 'waiting', 'b'), fact(2, 'checking'), fact(3, 'failure'), fact(4, 'success')];
  expect(since(facts, ['a', 'b'])).toBe(1);
});

test('does not count what the gate said before the pull request was opened or once it is closed', () => {
  expect(since([fact(1, 'waiting'), fact(2, 'opened')])).toBeNull();
  expect(since([fact(1, 'opened'), fact(2, 'closed'), fact(0, 'waiting')])).toBeNull();
});

test('waits again after the branch is pushed back to an earlier commit', () => {
  const pushed = [fact(1, 'waiting'), fact(2, 'checking', 'b')];
  expect(since([...pushed, fact(3, 'checking')], ['a'], ['a', 'b'])).toBeNull();
  expect(since([...pushed, fact(3, 'checking'), fact(4, 'waiting')], ['a'], ['a', 'b'])).toBe(4);
});

test('keeps waiting when a commit left by a force push is used elsewhere', () => {
  expect(since([fact(1, 'waiting'), fact(2, 'success', 'b')], ['a'], ['a', 'b'])).toBe(1);
});
