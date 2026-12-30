import { expect, test } from 'vitest';
import { MAX_CALLS, progress } from './waits';

test('says that not everything was read when the last call still asks for another', () => {
  expect(progress({ more: true }, 1)).toEqual({ reading: true, problem: undefined });
  // A problem also keeps the screen from saying that nothing is waiting.
  const last = progress({ more: true }, MAX_CALLS);
  expect(last.reading).toBe(false);
  expect(last.problem).toMatch(/Not everything could be read/);
  expect(progress({ more: false }, MAX_CALLS)).toEqual({ reading: false, problem: undefined });
});
