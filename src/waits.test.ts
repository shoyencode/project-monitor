import { expect, test } from 'vitest';
import { duration, MAX_CALLS, progress } from './waits';

test('says that not everything was read when the last call still asks for another', () => {
  expect(progress({ more: true }, 1)).toEqual({ reading: true, problem: undefined });
  // A problem also keeps the screen from saying that nothing is waiting.
  const last = progress({ more: true }, MAX_CALLS);
  expect(last.reading).toBe(false);
  expect(last.problem).toMatch(/Not everything could be read/);
  expect(progress({ more: false }, MAX_CALLS)).toEqual({ reading: false, problem: undefined });
});

test('writes a length of time in its two largest units', () => {
  const minute = 60_000;
  expect([32_000, 45 * minute, 300 * minute, 65 * minute, 1500 * minute, 2880 * minute].map(duration)).toEqual([
    '32 s',
    '45 min',
    '5 h',
    '1 h 5 min',
    '1 d 1 h',
    '2 d',
  ]);
});
