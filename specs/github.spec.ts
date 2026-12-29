import fixture from './fixtures/github.json' with { type: 'json' };
import { callApi, signIn } from './passkey';
import { expect, test } from './support';

test('The server lists each project with its state, current work and issues done and left', async ({ page }) => {
  await signIn(page);
  const answer = await callApi(page, '/api/projects');
  expect(answer.status).toBe(200);
  const { projects } = JSON.parse(answer.text);
  expect(projects).toHaveLength(3);
  expect(projects).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'alpha',
        url: 'https://github.com/owner/alpha',
        state: 'In progress',
        currentWork: [{ number: 1, title: 'Build the sign-in page', url: 'https://github.com/owner/alpha/issues/1' }],
        done: 2,
        left: 2,
      }),
      expect.objectContaining({ name: 'beta', state: 'Blocked', currentWork: [], done: 1, left: 2 }),
      expect.objectContaining({ name: 'gamma', state: 'Done', currentWork: [], done: 1, left: 0 }),
    ]),
  );
});

test('The GitHub key never reaches the browser', async ({ page }) => {
  await signIn(page);
  const answer = await callApi(page, '/api/projects');
  expect(answer.status).toBe(200);
  expect(answer.text).not.toContain(fixture.key);
  expect(await page.content()).not.toContain(fixture.key);
});
