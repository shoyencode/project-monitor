import type { Page } from '@playwright/test';
import { callApi, signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

/*
 * A week is a period of 7 days counted back from now, so that the last one is never a partial week. The fixture dates
 * its closed issues with "closed_days_ago": the fake GitHub answers the matching `closed_at`.
 * Counts go from the oldest week to the newest.
 */
const ALPHA = [0, 0, 0, 0, 0, 0, 0, 1]; // #3 three days ago; #6 is not planned; #4 is older than 8 weeks.
const BETA = [0, 0, 0, 0, 0, 0, 0, 0]; // #3 is a duplicate, not completed; #5 is a merged pull request.
const GAMMA = [0, 0, 0, 1, 0, 0, 0, 0]; // #1 thirty-one days ago.
const TOTAL = [0, 0, 0, 1, 0, 0, 0, 1];

/** What each week says, to the eye (the count) and to a screen reader (the whole text). */
const weeks = (counts: number[]) =>
  counts.map((count, i) => new RegExp(`^\\s*${count} finished, ${7 * (7 - i)} to ${7 * (8 - i)} days ago\\s*$`));

const pace = (page: Page, name: string) =>
  page.getByRole('article', { name }).getByRole('list', { name: 'Issues finished per week' });

const total = (page: Page) =>
  page.getByRole('region', { name: 'Pace of all projects' }).getByRole('list', { name: 'Issues finished per week' });

async function paceFromServer(page: Page) {
  await signIn(page);
  const answer = await callApi(page, '/api/projects');
  expect(answer.status).toBe(200);
  const { projects } = JSON.parse(answer.text) as { projects: { name: string; pace?: number[] }[] };
  return Object.fromEntries(projects.map((project) => [project.name, project.pace]));
}

test('The server counts the issues finished in each of the last 8 weeks', async ({ page }) => {
  expect(await paceFromServer(page)).toEqual({
    alpha: ALPHA,
    beta: BETA,
    gamma: GAMMA,
    'projects-management': [0, 0, 0, 0, 0, 0, 0, 0], // The tool: nothing finished.
  });
});

test('Each card shows the issues finished per week over the last 8 weeks', async ({ page }) => {
  await signIn(page);
  for (const [name, counts] of Object.entries({ alpha: ALPHA, beta: BETA, gamma: GAMMA })) {
    await expect(pace(page, name).getByRole('listitem')).toHaveText(weeks(counts));
  }
});

test('The dashboard shows the pace of all projects together', async ({ page }) => {
  await signIn(page);
  await expect(total(page).getByRole('listitem')).toHaveText(weeks(TOTAL));
});

test('The pace does not forecast an end date', async ({ page }) => {
  await signIn(page);
  await expect(pace(page, 'alpha')).toBeVisible();
  await expect(total(page)).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText(
    /forecast|estimated|expected|remaining time|finish(es|ed)? by/i,
  );
});

test('The pace is readable by screen readers, accessible in light and dark and fits the screen', async ({ page }) => {
  await signIn(page);
  await expect(pace(page, 'alpha').getByRole('listitem')).toHaveCount(8);
  await expect(total(page).getByRole('listitem')).toHaveCount(8);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
