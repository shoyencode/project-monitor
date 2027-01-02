import type { Page } from '@playwright/test';
import { signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

/* More items than the fake GitHub holds: these tests answer for the server. */

const TITLE = 'Keep the notes of the phone and of the computer the same, without ever losing an edit made offline';

const items = Array.from({ length: 60 }, (_, index) => ({
  number: index + 1,
  title: index === 0 ? TITLE : `Item ${index + 1}`,
  url: `https://github.com/owner/alpha/issues/${index + 1}`,
  type: 'pull',
  status: 'In progress',
}));

/** Signs in on a screen of this size and opens a project holding 60 items. */
async function openProject(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await signIn(page);
  await page.route('**/api/projects/alpha', (route) =>
    route.fulfill({ json: { name: 'alpha', url: 'https://github.com/owner/alpha', items } }),
  );
  await page.getByRole('article', { name: 'alpha' }).getByRole('link', { name: 'alpha', exact: true }).click();
  // The search is the project page's own: until it shows, the dashboard's lists could still be on screen.
  await expect(page.getByRole('searchbox', { name: 'Search' })).toBeVisible();
}

/** The search, the filters, at least this many items and the buttons show entirely, with nothing to scroll. */
async function expectFits(page: Page, atLeast: number) {
  const lines = page.getByRole('listitem');
  expect(await lines.count()).toBeGreaterThanOrEqual(atLeast);
  const overflow = await page.evaluate(() => ({
    down: document.documentElement.scrollHeight - window.innerHeight,
    sideways: document.documentElement.scrollWidth - window.innerWidth,
  }));
  expect(overflow.down).toBeLessThanOrEqual(0);
  expect(overflow.sideways).toBeLessThanOrEqual(0);
  const parts = [
    page.getByRole('searchbox', { name: 'Search' }),
    page.getByRole('combobox', { name: 'Type' }),
    page.getByRole('combobox', { name: 'Status' }),
    page.getByRole('link', { name: 'Open on GitHub' }),
    page.getByRole('button', { name: 'Older' }),
    ...(await lines.all()),
  ];
  for (const part of parts) await expect(part).toBeInViewport({ ratio: 1 });
  for (const line of await lines.all()) {
    await expect(line.getByRole('link')).toContainText('#');
    await expect(line.getByText('In progress', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(line.getByText('Pull request', { exact: true })).toBeInViewport({ ratio: 1 });
  }
  // A long title takes one line, and is still read in full.
  const long = page.getByRole('link', { name: `#1 ${TITLE}`, exact: true });
  expect((await long.boundingBox())?.height ?? 0).toBeLessThan(32);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
  }
}

test('A project page shows 12 items on a small PC screen without scrolling', async ({ page }) => {
  await openProject(page, { width: 1366, height: 650 });
  await expectFits(page, 12);
});

test('A project page shows 7 items on a phone without scrolling', async ({ page }) => {
  await openProject(page, { width: 390, height: 760 });
  await expectFits(page, 7);
});

test('A taller window shows more items of a project, still without scrolling', async ({ page }) => {
  await openProject(page, { width: 1920, height: 950 });
  await expectFits(page, 20);
});
