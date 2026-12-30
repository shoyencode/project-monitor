import type { Page } from '@playwright/test';
import { signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

const SYNC = '**/api/waits/sync';

/** A pull request as the server answers it while it waits for the owner's approval. */
const waiting = (number: number, since: string) => ({
  repository: 'alpha',
  number,
  url: `https://github.com/owner/alpha/pull/${number}`,
  since,
});

/** Signs in, then shows the dashboard again with these answers of the server, one per call, the last one kept. */
async function dashboard(page: Page, ...answers: { status?: number; json: unknown }[]) {
  await signIn(page);
  let call = 0;
  await page.route(SYNC, (route) => {
    const answer = answers[Math.min(call++, answers.length - 1)] as (typeof answers)[number];
    return route.fulfill(answer);
  });
  await page.reload();
  return page.getByRole('region', { name: 'Waiting for your approval' });
}

test('The dashboard says which pull requests wait for approval and since when', async ({ page }) => {
  const since = '2026-12-29T21:08:00.000Z';
  const section = await dashboard(page, { json: { waits: [waiting(5, since)], more: false } });
  const item = section.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'alpha #5' }) });
  await expect(item.getByRole('link')).toHaveAttribute('href', 'https://github.com/owner/alpha/pull/5');
  await expect(item.locator('time')).toHaveAttribute('datetime', since);
  await expect(item.getByText(/Dec/)).toBeVisible();
  // A monitoring screen: nothing there lets the reader act.
  await expect(section.getByRole('button')).toHaveCount(0);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('The dashboard keeps reading until the approval waits are complete', async ({ page }) => {
  const first = waiting(5, '2026-12-29T21:08:00.000Z');
  const second = waiting(7, '2026-12-29T22:00:00.000Z');
  const section = await dashboard(
    page,
    { json: { waits: [first], more: true } },
    { json: { waits: [first, second], more: false } },
  );
  await expect(section.getByRole('link', { name: 'alpha #7' })).toBeVisible();
  await expect(section.getByRole('listitem')).toHaveCount(2);
});

test('The dashboard says when nothing waits for approval', async ({ page }) => {
  const section = await dashboard(page, { json: { waits: [], more: false } });
  await expect(section.getByText('Nothing is waiting for your approval.')).toBeVisible();
  await expect(section.getByRole('listitem')).toHaveCount(0);
});

test('The dashboard says when approval waits could not be read and still shows the projects', async ({ page }) => {
  const section = await dashboard(page, { status: 502, json: { error: 'GitHub could not be read.' } });
  await expect(section.getByText(/could not be read/)).toBeVisible();
  await expect(section.getByText('Nothing is waiting')).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'alpha' })).toBeVisible();
  await checkAccessibility(page);
});

test('Only a signed-in device can start the reading of approval waits', async ({ page }) => {
  const sync = () =>
    page.evaluate(async () => {
      const response = await fetch('/api/waits/sync', { method: 'POST' });
      return { status: response.status, body: await response.json() };
    });
  await page.goto('/');
  expect((await sync()).status).toBe(401);
  await signIn(page);
  const answer = await sync();
  expect(answer.status).toBe(200);
  expect(Array.isArray(answer.body.waits)).toBe(true);
});

/**
 * Reads the waits of the fake GitHub from the server until it has read everything, and returns since when each
 * pull request of gamma waits. What the fixture says of each one is in "approvals" and "statuses".
 */
async function waitingSince(page: Page) {
  await signIn(page);
  return page.evaluate(async () => {
    for (let call = 0; call < 20; call++) {
      const response = await fetch('/api/waits/sync', { method: 'POST' });
      if (!response.ok) break;
      const { waits, more } = (await response.json()) as { waits: Waiting[]; more: boolean };
      type Waiting = { repository: string; number: number; since: string };
      if (more) continue;
      return Object.fromEntries(waits.filter((w) => w.repository === 'gamma').map((w) => [w.number, w.since]));
    }
    return {} as Record<string, string>;
  });
}

const since = (time: string) => `2026-12-29T${time}:00.000Z`;

test('A pull request waiting for approval is listed since the first request', async ({ page }) => {
  const waits = await waitingSince(page);
  expect(waits[101]).toBe(since('10:01'));
});

test('A wait ends on approval of the waiting commit, when sent back, superseded or closed', async ({ page }) => {
  const waits = await waitingSince(page);
  expect(waits[101]).toBeDefined();
  for (const ended of [102, 103, 104, 105, 106]) expect(waits[ended], `#${ended}`).toBeUndefined();
});

test('An approval of another commit does not end the wait', async ({ page }) => {
  expect((await waitingSince(page))[107]).toBe(since('10:00'));
});

test('A request made after a wait ended is a new wait', async ({ page }) => {
  expect((await waitingSince(page))[108]).toBe(since('10:10'));
});

test('A later status on a commit below the head does not end the wait', async ({ page }) => {
  const waits = await waitingSince(page);
  expect(waits[109]).toBe(since('10:00'));
  expect(waits[110]).toBe(since('10:00'));
});

test('A status posted before a pull request was opened or after it was closed does not count', async ({ page }) => {
  const waits = await waitingSince(page);
  expect(waits[101]).toBeDefined();
  expect(waits[106]).toBeUndefined();
  expect(waits[111]).toBeUndefined();
});
