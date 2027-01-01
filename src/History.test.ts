import { afterEach, expect, test, vi } from 'vitest';
import { readPage } from './History';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('says so, and stops saying that it checks, when the history cannot be read again', async () => {
  const events = [{ title: 'first reading' }];
  let histories = 0;
  vi.stubGlobal('fetch', async (address: string) => {
    if (address === '/api/waits/sync') return Response.json({ waits: [], more: false, changed: true });
    return histories++
      ? Response.json({ error: 'GitHub could not be read.' }, { status: 502 })
      : Response.json({ events });
  });
  const shown: unknown[] = [];
  const page = await readPage(
    () => true,
    (data) => shown.push(data),
  );
  expect(shown).toEqual([{ events, reading: true }]);
  expect(page).toEqual({ events, problem: 'The history could not be read again. GitHub could not be read.' });
});
