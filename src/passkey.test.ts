import { afterEach, expect, test, vi } from 'vitest';
import { post, ServerError } from './passkey';

afterEach(() => vi.unstubAllGlobals());

test('writes a sentence for the reader when the server fails', async () => {
  for (const [response, sentence] of [
    [new Response('error code: 1101', { status: 500 }), 'The server had a problem. Try again later.'],
    [new Response('<html>'), 'The server had a problem. Try again later.'],
    [Response.json({ error: 'Wrong setup code' }, { status: 403 }), 'Wrong setup code'],
  ] as const) {
    vi.stubGlobal('fetch', async () => response);
    await expect(post('sign-in/options')).rejects.toStrictEqual(new ServerError(sentence));
  }
});

test('leaves a request that cannot be sent as it is', async () => {
  vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Failed to fetch')));
  await expect(post('sign-out')).rejects.toBeInstanceOf(TypeError);
});
