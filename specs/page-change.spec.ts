import type { Page } from '@playwright/test';
import { addAuthenticator, registerDevice, signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const signInButton = (page: Page) => page.getByRole('button', { name: 'Sign in with a passkey' });

/** Follows a link as with a keyboard. */
async function follow(page: Page, name: string) {
  const link = page.getByRole('link', { name, exact: true });
  await link.focus();
  await page.keyboard.press('Enter');
}

const openProject = (page: Page) => follow(page, 'alpha');

/** The main heading says this and has the keyboard focus. */
async function expectOn(page: Page, name: string) {
  await expect(heading(page)).toHaveText(name);
  await expect(heading(page)).toBeFocused();
}

const focused = (page: Page) => page.evaluate(() => document.activeElement?.tagName);

test('The window title names the page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Project Monitor');
  await signIn(page);
  await expect(page).toHaveTitle('Projects – Project Monitor');
  await follow(page, 'History');
  await expect(page).toHaveTitle('History – Project Monitor');
  await follow(page, 'All projects');
  await expect(page).toHaveTitle('Projects – Project Monitor');
  await openProject(page);
  await expect(page).toHaveTitle('alpha – Project Monitor');
  await page.goBack();
  await follow(page, 'beta');
  await expect(page).toHaveTitle('beta – Project Monitor');
  await page.goBack();
  await expect(page).toHaveTitle('Projects – Project Monitor');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveTitle('Project Monitor');
});

test('A change of page puts the keyboard focus on the heading of the new page', async ({ page }) => {
  await signIn(page);
  await follow(page, 'History');
  await expectOn(page, 'History');
  await follow(page, 'All projects');
  await expectOn(page, 'Projects');
  await openProject(page);
  await expectOn(page, 'alpha');
  await page.goBack();
  await expectOn(page, 'Projects');
  await follow(page, 'History');
  // Back only once History is shown: sooner, the application never leaves the dashboard.
  await expectOn(page, 'History');
  await page.goBack();
  await expectOn(page, 'Projects');
  await openProject(page);
  await follow(page, 'All projects');
  await expectOn(page, 'Projects');
  await checkAccessibility(page);
});

test('Signing in and signing out put the focus on the heading', async ({ page }) => {
  await addAuthenticator(page);
  await page.goto('/');
  await registerDevice(page);
  await expectOn(page, 'Projects');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(signInButton(page)).toBeVisible();
  await expect(heading(page)).toBeFocused();
  await checkAccessibility(page);
  await signInButton(page).click();
  await expectOn(page, 'Projects');
});

test('Opening or reloading the application does not move the focus', async ({ page }) => {
  await page.goto('/');
  await expect(signInButton(page)).toBeVisible();
  expect(await focused(page)).toBe('BODY');
  await signIn(page);
  for (const [address, title] of [
    ['/', 'Projects'],
    ['/#/-/history', 'History'],
    ['/#/alpha', 'alpha'],
  ] as const) {
    await page.goto(address);
    await page.reload();
    await expect(page).toHaveTitle(`${title} – Project Monitor`);
    await expect(page.getByRole('status').filter({ hasText: /Loading|Checking/ })).toHaveCount(0);
    expect(await focused(page), address).toBe('BODY');
  }
});

test('A server failure on the session or on signing out says that the server had a problem', async ({ page }) => {
  const problem = page.getByRole('alert').filter({ hasText: 'The server had a problem. Try again later.' });
  const unsent = page.getByRole('alert').filter({ hasText: 'Check your connection' });
  const retry = page.getByRole('button', { name: 'Try again' });
  const failures = [
    { status: 500, contentType: 'text/plain', body: 'error code: 1101' },
    { status: 503, contentType: 'text/html', body: '<!DOCTYPE html><title>Error 1102</title>' },
  ];
  await signIn(page);
  for (const [address, act] of [
    [
      '**/api/auth/session',
      async () => {
        await page.reload();
      },
    ],
    [
      '**/api/auth/sign-out',
      async () => {
        await page.getByRole('button', { name: 'Sign out' }).click();
      },
    ],
  ] as const) {
    for (const answer of [...failures, undefined]) {
      await page.route(address, (route) => (answer ? route.fulfill(answer) : route.abort()));
      await act();
      await expect(answer ? problem : unsent, address).toBeVisible();
      await expect(retry).toBeVisible();
      await checkAccessibility(page);
      await page.unroute(address);
      await retry.click();
      await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
    }
  }
});
