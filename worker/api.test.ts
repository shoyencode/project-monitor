import { expect, test } from 'vitest';
import { respond } from './api';
import { memoryStore } from './auth/memory-store';

const get = (path: string) => respond(new Request(`https://example.test${path}`), memoryStore());

test('answers when the application is healthy', async () => {
  const response = await get('/api/health');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

test('gives a visitor nothing else, known address or not', async () => {
  expect((await get('/api/projects')).status).toBe(401);
  expect((await get('/api/nothing')).status).toBe(401);
});
