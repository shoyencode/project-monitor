import type { Page } from '@playwright/test';
import { signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

/* The 50 events the server gives at most, invented here so that their titles and order are known. */

const TITLE = 'Keep the notes of the phone and of the computer the same, without ever losing an edit made offline';

const events = Array.from({ length: 50 }, (_, index) => ({
  project: 'alpha',
  type: 'issue',
  number: index + 1,
  title: index === 0 ? TITLE : `Task ${index + 1}`,
  url: `https://github.com/owner/alpha/issues/${index + 1}`,
  kind: 'done',
  at: new Date(Date.UTC(2026, 11, 29, 12, 50 - index)).toISOString(),
}));

/** Signs in on a screen of this size and opens the history. */
async function openHistory(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await signIn(page);
  await page.route('**/api/history', (route) =>
    route.fulfill({ json: { events, waits: { count: 4, median: 2_700_000, longest: 18_000_000 } } }),
  );
  await page.getByRole('link', { name: 'History' }).click();
  // The statistics come with the events: until then, the dashboard's own lists could still be on screen.
  await expect(page.getByRole('region', { name: 'Approval waits' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
}

/** At least this many events, the statistics and the buttons show entirely, with nothing to scroll. */
async function expectFits(page: Page, atLeast: number) {
  const lines = page.getByRole('listitem');
  const shown = await lines.count();
  expect(shown).toBeGreaterThanOrEqual(atLeast);
  const overflow = await page.evaluate(() => ({
    down: document.documentElement.scrollHeight - window.innerHeight,
    sideways: document.documentElement.scrollWidth - window.innerWidth,
  }));
  expect(overflow.down).toBeLessThanOrEqual(0);
  expect(overflow.sideways).toBeLessThanOrEqual(0);
  const parts = [
    page.getByRole('region', { name: 'Approval waits' }),
    page.getByRole('button', { name: 'Older' }),
    page.getByText(`1–${shown} of 50`),
    ...(await lines.all()),
  ];
  for (const part of parts) await expect(part).toBeInViewport({ ratio: 1 });
  for (const line of await lines.all()) {
    await expect(line.getByText('alpha', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(line.getByText('Issue closed as done', { exact: true })).toBeInViewport();
    await expect(line.locator('time')).toBeInViewport();
  }
  // A long title takes one line, and is still read in full.
  const long = page.getByRole('link', { name: `#1 ${TITLE}`, exact: true });
  expect((await long.boundingBox())?.height ?? 0).toBeLessThan(32);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
  }
}

test('The history shows 12 events and its statistics on a small PC screen without scrolling', async ({ page }) => {
  await openHistory(page, { width: 1366, height: 650 });
  await expectFits(page, 12);
  const statistics = await page.getByRole('region', { name: 'Approval waits' }).boundingBox();
  expect(statistics?.height ?? 0).toBeLessThan(60);
});

test('The history shows 8 events on a phone without scrolling', async ({ page }) => {
  await openHistory(page, { width: 390, height: 760 });
  await expectFits(page, 8);
});

test('Newer and Older reach every event of the history with the keyboard', async ({ page }) => {
  await openHistory(page, { width: 1366, height: 650 });
  const lines = page.getByRole('listitem');
  const size = await lines.count();
  const newer = page.getByRole('button', { name: 'Newer' });
  const older = page.getByRole('button', { name: 'Older' });
  const shows = async (first: number) => {
    const shown = events.slice(first - 1, first - 1 + size);
    const said = page.locator('[aria-live]').filter({ hasText: `${first}–${first + shown.length - 1} of 50` });
    await expect(said).toBeVisible();
    await expect(lines).toHaveText(shown.map(({ number }) => new RegExp(`#${number} `)));
  };
  await shows(1);
  await expect(newer).toHaveAttribute('aria-disabled', 'true');
  await older.focus();
  for (let first = 1 + size; first <= events.length; first += size) {
    await page.keyboard.press('Enter');
    await shows(first);
    await expect(older).toBeFocused();
  }
  await expect(older).toHaveAttribute('aria-disabled', 'true');

  // Reading the page again keeps the events on screen.
  const last = (Math.ceil(events.length / size) - 1) * size + 1;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('button', { name: 'Refresh' })).toHaveAttribute('aria-disabled', 'false');
  await shows(last);
  await newer.click();
  await shows(last - size);
});
