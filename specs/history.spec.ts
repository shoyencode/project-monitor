import type { Page } from '@playwright/test';
import { signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

/*
 * What happened is under "history" in the fixture: for each repository, its issues and pull requests with the time
 * they were opened and their events. There are 85 events to show. The latest 50 are the 25 of December and the 25
 * newest of the "Old task" issues of gamma, opened then closed one a day in November.
 */
const HISTORY = '**/api/history';

/** The history is read by pages: a very tall screen holds all its lines at once. */
async function openHistory(page: Page) {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 3000 });
  await page.getByRole('link', { name: 'History' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
}

async function history(page: Page) {
  await signIn(page);
  await openHistory(page);
  await expect(page.getByRole('listitem')).toHaveCount(50);
}

/** The lines about one issue or pull request, and among them those that say this. */
const about = (page: Page, project: string, title: string) =>
  page
    .getByRole('listitem')
    .filter({ has: page.getByText(project, { exact: true }) })
    .filter({ has: page.getByRole('link', { name: title }) });
const line = (page: Page, project: string, title: string, what: string) =>
  about(page, project, title).filter({ has: page.getByText(what, { exact: true }) });

/** Each line: project, title, what happened and when. */
async function expectLines(page: Page, lines: [string, string, string, string][]) {
  for (const [project, title, what, time] of lines) {
    await expect(line(page, project, title, what), `${title}: ${what}`).toHaveCount(1);
    await expect(line(page, project, title, what).locator('time')).toHaveAttribute('datetime', `2026-${time}:00Z`);
  }
}

test('The dashboard leads to a history of the latest 50 events, newest first', async ({ page }) => {
  await history(page);
  const times = await page
    .getByRole('listitem')
    .locator('time')
    .evaluateAll((all) => all.map((time) => Date.parse(time.getAttribute('datetime') ?? '')));
  expect(times).toHaveLength(50);
  expect(times).toEqual([...times].sort((a, b) => b - a));
  await expect(line(page, 'gamma', 'Old task 118', 'Issue closed as done')).toHaveCount(1);
  await expect(about(page, 'gamma', 'Old task 118')).toHaveCount(1);
  await expect(about(page, 'gamma', 'Old task 117')).toHaveCount(0);
  await page.getByRole('link', { name: 'All projects' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
});

test('Each event of the history says its project and time and links to GitHub', async ({ page }) => {
  await history(page);
  const merged = line(page, 'beta', 'Accepted change', 'Pull request merged');
  await expect(merged.getByRole('link')).toHaveAttribute('href', 'https://github.com/owner/beta/pull/5');
  await expect(merged.locator('time')).toContainText(/Dec/);
  const closed = line(page, 'alpha', 'Set up the project', 'Issue closed as done');
  await expect(closed.getByRole('link')).toHaveAttribute('href', 'https://github.com/owner/alpha/issues/3');
});

test('The history says when issues are opened, reopened and closed, as done or not planned', async ({ page }) => {
  await history(page);
  await expectLines(page, [
    ['alpha', 'Add search', 'Issue opened', '12-29T08:10'],
    ['alpha', 'Add search', 'Issue closed as done', '12-29T09:00'],
    ['alpha', 'Add search', 'Issue reopened', '12-29T10:00'],
    ['alpha', 'Dropped idea', 'Issue closed as not planned', '12-29T17:00'],
    // As on the project page, a duplicate is not done.
    ['beta', 'First step', 'Issue closed as not planned', '12-29T16:30'],
  ]);
});

test('The history says when pull requests are opened, merged or closed without merge', async ({ page }) => {
  await history(page);
  await expectLines(page, [
    ['alpha', 'A pull request, not an issue', 'Pull request opened', '12-29T18:00'],
    ['beta', 'Half-written change', 'Pull request opened', '12-29T17:30'],
    ['beta', 'Accepted change', 'Pull request opened', '12-29T12:30'],
    ['beta', 'Accepted change', 'Pull request merged', '12-29T18:30'],
    ['beta', 'Abandoned change', 'Pull request closed without merge', '12-29T19:00'],
  ]);
  // A merge also closes the pull request on GitHub: it is one event, not two.
  await expect(about(page, 'beta', 'Accepted change')).toHaveCount(2);
});

test('The history says when blocked and in-progress are added or removed', async ({ page }) => {
  await history(page);
  await expectLines(page, [
    ['alpha', 'Add search', '“blocked” added', '12-29T11:00'],
    ['alpha', 'Add search', '“blocked” removed', '12-29T12:00'],
    ['alpha', 'Add search', '“in-progress” added', '12-29T13:00'],
    ['alpha', 'Add search', '“in-progress” removed', '12-29T14:00'],
    ['alpha', 'Build the sign-in page', '“in-progress” added', '12-29T16:00'],
    ['beta', 'Waiting for an access', '“blocked” added', '12-29T15:30'],
  ]);
  // No other label is shown: these are its opening, closing, reopening and four label events.
  await expect(about(page, 'alpha', 'Add search')).toHaveCount(7);
});

test('The history says when it is loading, empty or failed, and can be tried again', async ({ page }) => {
  await signIn(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(HISTORY, async (route) => {
    await held;
    await route.fulfill({ json: { events: [] } });
  });
  await openHistory(page);
  await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toBeVisible();
  release();
  await expect(page.getByText('Nothing has happened yet')).toBeVisible();
  await checkAccessibility(page);

  await page.unroute(HISTORY);
  await page.route(HISTORY, (route) => route.fulfill({ status: 502, json: { error: 'GitHub could not be read.' } }));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('GitHub could not be read.');
  await checkAccessibility(page);
  await page.unroute(HISTORY);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(50);
});

test('The history is only shown to a signed-in device', async ({ page }) => {
  await history(page);
  const status = () => page.evaluate(async () => (await fetch('/api/history')).status);
  expect(await status()).toBe(200);
  await page.context().clearCookies();
  expect(await status()).toBe(401);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Set up this device' })).toBeVisible();
  await expect(page.getByText('Accepted change')).toHaveCount(0);

  // The session can also end while the dashboard is open.
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  const link = page.getByRole('link', { name: 'History' });
  // Once the dashboard has read everything: it would otherwise show the sign-in by itself.
  await expect(page.getByRole('article', { name: 'alpha' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.context().clearCookies();
  await link.click();
  await expect(page.getByRole('button', { name: 'Set up this device' })).toBeVisible();
});

test('The history is accessible in light and dark and fits the screen', async ({ page }) => {
  await history(page);
  // A monitoring screen: nothing on a line lets the reader act.
  await expect(page.getByRole('listitem').getByRole('button')).toHaveCount(0);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('The history shows its events while approval waits are still being read', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/waits/sync', async (route) => {
    await held;
    await route.continue();
  });
  await signIn(page);
  await openHistory(page);
  await expect(page.getByRole('listitem')).toHaveCount(50);
  await expect(page.getByRole('status')).toHaveText('Checking for new approvals…');
  await checkAccessibility(page);
  release();
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('listitem')).toHaveCount(50);
});
