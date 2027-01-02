import type { Page } from '@playwright/test';
import { callApi, signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

const PROJECT = '**/api/projects/alpha';

const item = (number: number, extra = {}) => ({
  number,
  title: `Item ${number}`,
  url: `https://github.com/owner/alpha/issues/${number}`,
  type: 'issue',
  status: 'To do',
  ...extra,
});

async function openProject(page: Page, name = 'alpha') {
  await page.getByRole('article', { name }).getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** The line of one issue or pull request. */
const line = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title });

test('A project page lists its issues and pull requests with their status', async ({ page }) => {
  await signIn(page);
  await openProject(page);
  await expect(page.getByRole('listitem')).toHaveCount(6);
  for (const [number, title, type, status] of [
    [1, 'Build the sign-in page', 'Issue', 'In progress'],
    [2, 'Add search', 'Issue', 'To do'],
    [3, 'Set up the project', 'Issue', 'Done'],
    [6, 'Dropped idea', 'Issue', 'Not planned'],
    [5, 'A pull request, not an issue', 'Pull request', 'Open'],
  ] as const) {
    await expect(line(page, title)).toContainText(`#${number}`);
    await expect(line(page, title).getByRole('link')).toHaveAttribute('href', new RegExp(`/alpha/\\w+/${number}$`));
    await expect(line(page, title).getByText(type, { exact: true })).toBeVisible();
    await expect(line(page, title).getByText(status, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole('link', { name: /Add search/ })).toHaveAttribute(
    'href',
    'https://github.com/owner/alpha/issues/2',
  );
  await page.getByRole('link', { name: 'All projects' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
  await openProject(page, 'beta');
  for (const [title, status] of [
    ['Waiting for an access', 'Blocked'],
    ['Half-written change', 'Draft'],
    ['Accepted change', 'Merged'],
    ['Abandoned change', 'Closed'],
  ] as const) {
    await expect(line(page, title).getByText(status, { exact: true })).toBeVisible();
  }
});

test('A project page can be searched by title or number', async ({ page }) => {
  await signIn(page);
  await openProject(page);
  const search = page.getByRole('searchbox', { name: 'Search' });
  await search.fill('SEARCH');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await expect(line(page, 'Add search')).toBeVisible();
  await search.fill('tests write');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await search.fill('#4');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await expect(line(page, 'Write the tests')).toBeVisible();
});

test('A project page can be filtered by type and status', async ({ page }) => {
  await signIn(page);
  await openProject(page);
  const type = page.getByRole('combobox', { name: 'Type' });
  const status = page.getByRole('combobox', { name: 'Status' });
  await type.selectOption('Pull requests');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await type.selectOption('Issues');
  await expect(page.getByRole('listitem')).toHaveCount(5);
  await status.selectOption('Done');
  await expect(page.getByRole('listitem')).toHaveCount(2);
  // Each combination below differs from what any one of its filters gives alone.
  const search = page.getByRole('searchbox', { name: 'Search' });
  await search.fill('search');
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await status.selectOption('To do');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await search.fill('');
  await type.selectOption('Pull requests');
  await status.selectOption('Done');
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await status.selectOption('Open');
  await expect(page.getByRole('listitem')).toHaveCount(1);
});

test('A project page says when nothing matches and clears the filters', async ({ page }) => {
  await signIn(page);
  await openProject(page);
  await page.getByRole('combobox', { name: 'Type' }).selectOption('Pull requests');
  await page.getByRole('searchbox', { name: 'Search' }).fill('nothing like this');
  await expect(page.getByText('Nothing matches')).toBeVisible();
  await checkAccessibility(page);
  await page.getByRole('button', { name: 'Clear search and filters' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(6);
});

test('A project page says when it is loading and when it is empty', async ({ page }) => {
  await signIn(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(PROJECT, async (route) => {
    await held;
    await route.fulfill({ json: { name: 'alpha', url: 'https://github.com/owner/alpha', items: [] } });
  });
  await openProject(page);
  await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toBeVisible();
  release();
  await expect(page.getByText('No issues or pull requests yet')).toBeVisible();
  await checkAccessibility(page);
});

test('A project page says why it failed and lets the reader try again', async ({ page }) => {
  await signIn(page);
  await page.route(PROJECT, (route) => route.fulfill({ status: 502, json: { error: 'GitHub could not be read.' } }));
  await openProject(page);
  await expect(page.getByRole('alert')).toContainText('GitHub could not be read.');
  await checkAccessibility(page);
  await page.unroute(PROJECT);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(line(page, 'Add search')).toBeVisible();
});

test('A project is only shown to a signed-in device', async ({ page }) => {
  await signIn(page);
  await openProject(page);
  expect((await callApi(page, '/api/projects/alpha')).status).toBe(200);
  await page.context().clearCookies();
  expect((await callApi(page, '/api/projects/alpha')).status).toBe(401);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Set up this device' })).toBeVisible();
  await expect(page.getByText('Add search')).toHaveCount(0);

  // The session can also end while the dashboard is open: choosing a project then shows the sign-in.
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  const link = page.getByRole('article', { name: 'alpha' }).getByRole('link', { name: 'alpha', exact: true });
  await expect(link).toBeVisible();
  await page.context().clearCookies();
  await link.click();
  await expect(page.getByRole('button', { name: 'Set up this device' })).toBeVisible();
});

test('A project with many issues shows them a page at a time', async ({ page }) => {
  await signIn(page);
  const items = Array.from({ length: 60 }, (_, index) => item(index + 1));
  await page.route(PROJECT, (route) =>
    route.fulfill({ json: { name: 'alpha', url: 'https://github.com/owner/alpha', items } }),
  );
  await openProject(page);
  // A page holds what fits the window: the first one says how much that is.
  await expect(page.getByRole('status').filter({ hasText: /^1–\d+ of 60$/ })).toBeVisible();
  const size = await page.getByRole('listitem').count();
  expect(size).toBeGreaterThanOrEqual(7);
  expect(size).toBeLessThan(30);
  const newer = page.getByRole('button', { name: 'Newer' });
  const older = page.getByRole('button', { name: 'Older' });
  const said = (first: number, last: number) => page.getByRole('status').filter({ hasText: `${first}–${last} of 60` });
  const shows = async (first: number) => {
    const last = Math.min(first + size - 1, items.length);
    await expect(said(first, last)).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveText(
      items.slice(first - 1, last).map(({ number }) => new RegExp(`#${number} Item ${number}(?!\\d)`)),
    );
  };
  await shows(1);
  await expect(newer).toHaveAttribute('aria-disabled', 'true');

  // Every item is reached with the keyboard, and the focus stays on the button.
  await older.focus();
  for (let first = 1 + size; first <= items.length; first += size) {
    await page.keyboard.press('Enter');
    await shows(first);
    await expect(older).toBeFocused();
  }
  await expect(older).toHaveAttribute('aria-disabled', 'true');
  await newer.click();
  const pages = Math.ceil(items.length / size);
  await shows((pages - 2) * size + 1);

  // A new search or filter starts again from the first page.
  await page.getByRole('searchbox', { name: 'Search' }).fill('item');
  await shows(1);
  await older.click();
  await page.getByRole('combobox', { name: 'Type' }).selectOption('Issues');
  await shows(1);
  await older.click();
  await page.getByRole('combobox', { name: 'Status' }).selectOption('To do');
  await shows(1);
});

test('A project page is accessible in light and dark and fits the screen', async ({ page }) => {
  await signIn(page);
  await openProject(page);
  await expect(line(page, 'Add search')).toBeVisible();
  // Nothing on a line can change the project.
  await expect(page.getByRole('listitem').getByRole('button')).toHaveCount(0);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
