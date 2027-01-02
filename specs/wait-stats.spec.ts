import type { Page } from '@playwright/test';
import { signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

/*
 * The server reads the waits under "waited" in the fixture, where "now" is 15 February 2027. In the 30 days before,
 * four waits ended: 10 min, 30 min, 1 h (sent back, not approved) and 5 h. One of 2 days ended earlier, and the waits
 * of December are older still or not over. The "history" there replaces items of the history above, so that the
 * latest 50 events still hold as many of the others.
 */
/** The history is read by pages: a very tall screen holds all its lines at once. */
async function history(page: Page) {
  await signIn(page);
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 3000 });
  await page.getByRole('link', { name: 'History' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  return page.getByRole('region', { name: 'Approval waits' });
}

/** The value written next to this term. */
const value = (page: Page, term: string) =>
  page.getByRole('region', { name: 'Approval waits' }).locator(`dt:text-is("${term}") + dd`);

const line = (page: Page, title: string, what: string) =>
  page
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name: title }) })
    .filter({ has: page.getByText(what, { exact: true }) });

test('The history gives the number, median and longest of the approval waits of the last 30 days', async ({ page }) => {
  const section = await history(page);
  await expect(value(page, 'Waits')).toHaveText('4');
  await expect(value(page, 'Median')).toHaveText('45 min');
  await expect(value(page, 'Longest')).toHaveText('5 h');
  await expect(section).toContainText('last 30 days');
  // Waits overlap: their sum would mean nothing.
  await expect(section).not.toContainText('6 h 40 min');
  await expect(section.getByRole('definition')).toHaveCount(3);
  await expect(section).toContainText('Pull requests of projects-management without a gate status are not counted.');
});

test('The history says when an approval was asked and when it was given', async ({ page }) => {
  await history(page);
  for (const [title, what, time] of [
    ['Timed change', 'Approval asked', '2027-02-01T10:00'],
    ['Timed change', 'Approval given', '2027-02-01T10:10'],
    ['Returned change', 'Approval asked', '2027-02-03T10:00'],
  ] as const) {
    await expect(line(page, title, what)).toHaveCount(1);
    await expect(line(page, title, what).locator('time')).toHaveAttribute('datetime', `${time}:00.000Z`);
  }
  await expect(line(page, 'Timed change', 'Approval given').getByRole('link')).toHaveAttribute(
    'href',
    'https://github.com/owner/gamma/pull/201',
  );
  // This one was sent back: no approval was given.
  await expect(line(page, 'Returned change', 'Approval given')).toHaveCount(0);
});

test('The approval wait statistics are only shown to a signed-in device', async ({ page }) => {
  await history(page);
  await expect(value(page, 'Waits')).toHaveText('4');
  await page.context().clearCookies();
  const answer = await page.evaluate(async () => {
    const response = await fetch('/api/history');
    return { status: response.status, text: await response.text() };
  });
  expect(answer.status).toBe(401);
  expect(answer.text).not.toContain('median');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Set up this device' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Approval waits' })).toHaveCount(0);
});

test('The approval wait statistics are accessible in light and dark and fit the screen', async ({ page }) => {
  const section = await history(page);
  await expect(value(page, 'Longest')).toHaveText('5 h');
  await expect(section.getByRole('button')).toHaveCount(0);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
