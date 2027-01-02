import type { Page } from '@playwright/test';
import { addAuthenticator, registerDevice, signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

/* The local server cannot be made to fail: its answer is replaced by a page like the ones Cloudflare sends. */
const ERROR_1101 = { status: 500, contentType: 'text/plain', body: 'error code: 1101' };
const ERROR_1102 = {
  status: 503,
  contentType: 'text/html',
  body: '<!DOCTYPE html><title>Worker exceeded resource limits</title><h1>Error 1102</h1>',
};

const PROBLEM = 'The server had a problem. Try again later.';
const UNSENT = 'Check your connection, then try again.';
const WRITTEN = 'GitHub could not be read. Try again later.';
const WAITS = 'Approval waits could not be read.';

const alert = (page: Page) => page.getByRole('alert');
const signInButton = (page: Page) => page.getByRole('button', { name: 'Sign in with a passkey' });
const card = (page: Page) => page.getByRole('article', { name: 'alpha' });

test('A server failure while signing in says that the server had a problem', async ({ page }) => {
  await addAuthenticator(page);
  await page.goto('/');
  // A device without a passkey is still told so.
  await signInButton(page).click();
  await expect(alert(page)).toContainText('No passkey was used.');
  await registerDevice(page);
  await page.getByRole('button', { name: 'Sign out' }).click();

  for (const [address, failure] of [
    ['**/api/auth/sign-in/options', ERROR_1101],
    ['**/api/auth/sign-in', ERROR_1102],
  ] as const) {
    await page.route(address, (route) => route.fulfill(failure));
    await signInButton(page).click();
    await expect(alert(page), address).toHaveText(PROBLEM);
    await checkAccessibility(page);
    await page.unroute(address);
  }
  await signInButton(page).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
});

test('A server failure while setting up a device says that the server had a problem', async ({ page }) => {
  await addAuthenticator(page);
  await page.goto('/');
  await registerDevice(page, 'wrong-code');
  // What the server writes is still shown as it is.
  await expect(alert(page)).toHaveText('That setup code is wrong.');
  const create = page.getByRole('button', { name: 'Create a passkey' });
  await page.getByLabel('Setup code').fill('local-setup-code');
  for (const [address, failure] of [
    ['**/api/auth/register/options', ERROR_1102],
    ['**/api/auth/register', ERROR_1101],
  ] as const) {
    await page.route(address, (route) => route.fulfill(failure));
    await create.click();
    await expect(alert(page), address).toHaveText(PROBLEM);
    await page.unroute(address);
  }
});

test('A page the server failed to give says that the server had a problem', async ({ page }) => {
  await signIn(page);
  await expect(card(page)).toBeVisible();
  for (const { address, open, title } of [
    {
      address: '**/api/projects',
      open: async () => {
        await page.goto('/');
      },
      title: 'Projects could not be loaded',
    },
    {
      address: '**/api/history',
      open: async () => {
        await page.goto('/#/-/history');
        await page.reload();
      },
      title: 'The history could not be loaded',
    },
    {
      address: '**/api/projects/alpha',
      open: async () => {
        await page.goto('/#/alpha');
        await page.reload();
      },
      title: 'This project could not be loaded',
    },
  ]) {
    for (const failure of [ERROR_1101, ERROR_1102]) {
      await page.route(address, (route) => route.fulfill(failure));
      await open();
      await expect(alert(page), title).toContainText(title);
      await expect(alert(page), title).toContainText(PROBLEM);
      await page.unroute(address);
    }
    await checkAccessibility(page);

    await page.route(address, (route) => route.fulfill({ status: 502, json: { error: WRITTEN } }));
    await page.reload();
    await expect(alert(page), title).toContainText(WRITTEN);
    await page.unroute(address);
    await page.route(address, (route) => route.abort());
    await page.reload();
    await expect(alert(page), title).toContainText(UNSENT);
    await page.unroute(address);
  }
});

test('Approval waits the server failed to give say that the server had a problem', async ({ page }) => {
  await signIn(page);
  // The history is read by pages: a very tall screen holds all its lines at once.
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 3000 });
  const sync = '**/api/waits/sync';
  const region = page.getByRole('region', { name: 'Waiting for your approval' });
  for (const [answer, sentence] of [
    [ERROR_1101, `${WAITS} ${PROBLEM}`],
    [ERROR_1102, `${WAITS} ${PROBLEM}`],
    [{ status: 502, json: { error: WRITTEN } }, `${WAITS} ${WRITTEN}`],
    [undefined, `${WAITS} Check your connection.`],
  ] as const) {
    await page.route(sync, (route) => (answer ? route.fulfill(answer) : route.abort()));
    await page.goto('/');
    await page.reload();
    await expect(region.getByText(sentence, { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'History' }).click();
    await expect(page.getByRole('listitem')).toHaveCount(50);
    await expect(page.getByText(sentence, { exact: true })).toBeVisible();
    await page.unroute(sync);
  }
});
