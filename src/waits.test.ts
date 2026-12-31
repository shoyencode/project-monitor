import { expect, test, vi } from 'vitest';
import { duration, MAX_CALLS, progress, readWaits } from './waits';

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

test('says why the approval waits could not be read', async () => {
  const problem = async (fetch: () => Promise<Response>) => {
    vi.stubGlobal('fetch', fetch);
    const read = await readWaits();
    vi.unstubAllGlobals();
    return read === 'signed-out' ? read : read.problem;
  };
  const failed = 'Approval waits could not be read.';
  expect(await problem(async () => new Response('error code: 1101', { status: 500 }))).toBe(
    `${failed} The server had a problem. Try again later.`,
  );
  expect(await problem(async () => Response.json({ error: 'No key.' }, { status: 503 }))).toBe(`${failed} No key.`);
  expect(await problem(() => Promise.reject(new TypeError()))).toBe(`${failed} Check your connection.`);
});
