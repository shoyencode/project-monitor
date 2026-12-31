import { afterEach, expect, test, vi } from 'vitest';
import { readSession, signOut } from './App';

afterEach(() => vi.unstubAllGlobals());

const answer = (body: string) => vi.stubGlobal('fetch', async () => new Response(body));

test('an answer the application does not write is a server problem, even without an error status', async () => {
  for (const body of ['{}', 'null', '<!DOCTYPE html>']) {
    answer(body);
    expect(await readSession(), body).toBe('server');
    expect(await signOut(), body).toBe('server');
  }
});

test('the answers the application writes are read', async () => {
  answer('{"signedIn":true}');
  expect(await readSession()).toBe('signed-in');
  answer('{"signedIn":false}');
  expect(await readSession()).toBe('signed-out');
  expect(await signOut()).toBe('signed-out');
});

test('a request that cannot be sent is not a server problem', async () => {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Failed to fetch');
  });
  expect(await readSession()).toBe('unreachable');
  expect(await signOut()).toBe('unreachable');
});
