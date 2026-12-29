import { signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

const PROJECTS = '**/api/projects';

test('The dashboard shows where each project stands', async ({ page }) => {
  await signIn(page);
  const alpha = page.getByRole('article', { name: 'alpha' });
  await expect(alpha.getByText('In progress', { exact: true })).toBeVisible();
  await expect(alpha.getByRole('link', { name: /Build the sign-in page/ })).toBeVisible();
  await expect(alpha.getByText('2 done')).toBeVisible();
  await expect(alpha.getByText('2 left')).toBeVisible();
  await expect(page.getByRole('article', { name: 'beta' }).getByText('Blocked', { exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'gamma' }).getByText('0 left')).toBeVisible();
  await expect(page.getByRole('article').getByRole('button')).toHaveCount(0);
});

test('The dashboard says when it is loading', async ({ page }) => {
  await signIn(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(PROJECTS, async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toBeVisible();
  release();
  await expect(page.getByRole('article', { name: 'alpha' })).toBeVisible();
});

test('The dashboard says when there is no project', async ({ page }) => {
  await signIn(page);
  await page.route(PROJECTS, (route) => route.fulfill({ json: { projects: [] } }));
  await page.reload();
  await expect(page.getByText('No projects yet')).toBeVisible();
  await checkAccessibility(page);
});

test('The dashboard says when it failed and lets the reader try again', async ({ page }) => {
  await signIn(page);
  await page.route(PROJECTS, (route) => route.fulfill({ status: 500, json: { error: 'Failed' } }));
  await page.reload();
  await expect(page.getByRole('alert')).toBeVisible();
  await checkAccessibility(page);
  await page.unroute(PROJECTS);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('article', { name: 'alpha' })).toBeVisible();
});

test('The dashboard is accessible in light and dark and fits the screen', async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('article', { name: 'alpha' })).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
