import type { Page } from '@playwright/test';
import { callApi, signIn } from './passkey';
import { expect, test } from './support';

/*
 * alpha, beta and gamma are followed: their repository has the topic "agent-team" and is not archived. The fake GitHub
 * also holds the repositories of "unfollowed" in the fixture, each with open work, an issue finished this week and a
 * pull request waiting for approval: delta lacks the topic, epsilon is archived (a closed project).
 * projects-management, the tool that runs the projects, has no topic either and stays, by the owner's choice.
 */

/**
 * The answer for this repository differs from the one for a name the fake GitHub does not hold: it serves the
 * repository and the server says why it is left out, so its absence elsewhere means something.
 */
async function expectNotFollowed(page: Page, name: string) {
  const answer = await callApi(page, `/api/projects/${name}`);
  expect(answer.status).toBe(404);
  expect(JSON.parse(answer.text).error).toMatch(/not followed/i);
  const unknown = await callApi(page, '/api/projects/unknown');
  expect(unknown.status).toBe(404);
  expect(JSON.parse(unknown.text).error).not.toMatch(/not followed/i);
}

async function expectLeftOut(page: Page, name: string) {
  await signIn(page);
  await expectNotFollowed(page, name);
  const { projects } = JSON.parse((await callApi(page, '/api/projects')).text) as { projects: { name: string }[] };
  expect(projects.map((project) => project.name).sort()).toEqual(['alpha', 'beta', 'gamma', 'projects-management']);
  await expect(page.getByRole('article', { name: 'alpha' })).toBeVisible();
  await expect(page.getByRole('article', { name })).toHaveCount(0);
  await page.goto(`/#/${name}`);
  await expect(page.getByRole('main')).toContainText(/not followed/i);
}

/** Asks the server until it has read everything, and returns the repository of each pull request waiting. */
function waitingRepositories(page: Page) {
  return page.evaluate(async () => {
    for (let call = 0; call < 20; call++) {
      const response = await fetch('/api/waits/sync', { method: 'POST' });
      if (!response.ok) break;
      const { waits, more } = (await response.json()) as { waits: { repository: string }[]; more: boolean };
      if (!more) return waits.map((wait) => wait.repository);
    }
    return [];
  });
}

test('A repository that the factory did not create is left out', async ({ page }) => {
  await expectLeftOut(page, 'delta');
});

test('The tool that runs the projects stays, another repository without the topic does not', async ({ page }) => {
  await signIn(page);
  await expectNotFollowed(page, 'delta');
  await expect(page.getByRole('article', { name: 'projects-management' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'delta' })).toHaveCount(0);
  expect((await callApi(page, '/api/projects/projects-management')).status).toBe(200);
  const listed = await waitingRepositories(page);
  expect(listed).toContain('projects-management');
  expect(listed).not.toContain('delta');
});

test('A closed project is left out', async ({ page }) => {
  await expectLeftOut(page, 'epsilon');
});

test('The pace of all projects counts followed projects only', async ({ page }) => {
  await signIn(page);
  await expectNotFollowed(page, 'delta');
  await expectNotFollowed(page, 'epsilon');
  const weeks = page
    .getByRole('region', { name: 'Pace of all projects' })
    .getByRole('list', { name: 'Issues finished per week' })
    .getByRole('listitem');
  // Only alpha's issue of this week: delta and epsilon each finished one too.
  await expect(weeks.last()).toHaveText(/^\s*1 finished, 0 to 7 days ago\s*$/);
});

test('Approval waits are listed for followed projects only', async ({ page }) => {
  await signIn(page);
  await expectNotFollowed(page, 'delta');
  await expectNotFollowed(page, 'epsilon');
  const listed = await waitingRepositories(page);
  expect(listed).toContain('gamma');
  expect(listed).not.toContain('delta');
  expect(listed).not.toContain('epsilon');
});
