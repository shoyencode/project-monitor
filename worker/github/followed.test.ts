import { expect, test } from 'vitest';
import { isFollowed } from './followed';

test('a followed project has the factory topic and is not archived', () => {
  expect(isFollowed({ topics: ['website', 'agent-team'], archived: false })).toBe(true);
  expect(isFollowed({ topics: ['website'], archived: false })).toBe(false);
  expect(isFollowed({ topics: ['agent-team'], archived: true })).toBe(false);
  expect(isFollowed({})).toBe(false);
});
