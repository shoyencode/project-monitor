import { expect, test } from 'vitest';
import { readToolWaits } from './tool-waits';

test('reading the waits of the tool is one request, so a call stays within 50', async () => {
  let requests = 0;
  const repository = { url: '', isArchived: false, pullRequests: { pageInfo: { hasNextPage: false }, nodes: [] } };
  const answer = await readToolWaits('key', async () => {
    requests++;
    return Response.json({ data: { viewer: { login: 'owner', repository } } });
  });
  expect(requests).toBe(1);
  expect(answer).toEqual({ waits: [], unread: false });
});

test.each([
  ['GitHub refuses the request', () => new Response(null, { status: 502 })],
  ['GitHub answers with errors', () => Response.json({ errors: [{ message: 'no access' }] })],
  ['the key does not have the repository', () => Response.json({ data: { viewer: { repository: null } } })],
])('says that the tool could not be read when %s', async (_, respond) => {
  expect(await readToolWaits('key', async () => respond())).toEqual({ waits: [], unread: true });
});
