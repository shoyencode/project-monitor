import { addAuthenticator, callApi, registerDevice, signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

test('A visitor is offered to sign in with a passkey and cannot sign up', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible();
  await expect(page.getByRole('button', { name: /sign up|create (an )?account|register/i })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /sign up|create (an )?account|register/i })).toHaveCount(0);
  await checkAccessibility(page);
});

test('A wrong setup code does not register the device', async ({ page }) => {
  await addAuthenticator(page);
  await page.goto('/');
  await registerDevice(page, 'wrong-code');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toHaveCount(0);
  await checkAccessibility(page);
});

test('The owner stays signed in, signs out, and signs in again with the passkey', async ({ page }) => {
  await signIn(page);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
});

test('A device without a passkey cannot sign in', async ({ page }) => {
  await addAuthenticator(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toHaveCount(0);
});

test('A visitor gets no project data from the server', async ({ page }) => {
  await page.goto('/');
  const answer = await callApi(page, '/api/projects');
  expect(answer.status).toBe(401);
  expect(answer.text).not.toContain('alpha');
});
