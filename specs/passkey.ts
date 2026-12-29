import { expect, type Page } from '@playwright/test';

/** The value of the SETUP_CODE secret in dev mode. */
export const SETUP_CODE = 'local-setup-code';

/** Gives the page a virtual Face ID / Windows Hello, which holds no passkey yet. */
export async function addAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

export async function registerDevice(page: Page, code = SETUP_CODE) {
  await page.getByRole('button', { name: 'Set up this device' }).click();
  await page.getByLabel('Setup code').fill(code);
  await page.getByRole('button', { name: 'Create a passkey' }).click();
}

export async function signIn(page: Page) {
  await addAuthenticator(page);
  await page.goto('/');
  await registerDevice(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
}

/** Calls the API from the page, with its session. */
export function callApi(page: Page, path: string) {
  return page.evaluate(async (url) => {
    const response = await fetch(url);
    return { status: response.status, text: await response.text() };
  }, path);
}
