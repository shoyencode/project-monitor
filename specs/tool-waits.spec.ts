import type { Page } from '@playwright/test';
import { signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

/**
 * The pull requests of the tool that runs the projects, projects-management, have no status of the gate. One waits
 * for the owner when it is open, not a draft, not in conflict, has auto-merge on, and the owner has neither approved
 * its last commit nor asked for changes on it. The cases are in "tool.pulls" of the fake GitHub; "pulls" holds one
 * of another repository. Its wait starts when auto-merge was turned on. GitHub does not date a push, so when the last
 * commit is newer than that, no start is given.
 */

/** The section once the server has answered from the fake GitHub, with pull request 411 of the tool in it. */
async function waits(page: Page) {
  await signIn(page);
  const section = page.getByRole('region', { name: 'Waiting for your approval' });
  await expect(section.getByRole('link', { name: 'projects-management #411' })).toBeVisible();
  return section;
}

const tool = (page: Page, number: number) =>
  page
    .getByRole('region', { name: 'Waiting for your approval' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name: `projects-management #${number}` }) });

test('A pull request of the tool that waits is listed with its link and since when', async ({ page }) => {
  const section = await waits(page);
  const item = tool(page, 411);
  await expect(item.getByRole('link')).toHaveAttribute('href', 'https://github.com/owner/projects-management/pull/411');
  await expect(item.locator('time')).toHaveAttribute('datetime', '2026-12-29T12:00:00.000Z');
  // The list does not look at the checks of the tool, and says so there only.
  await expect(item.getByText(/checks not looked at/i)).toBeVisible();
  const gated = section.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'gamma #101' }) });
  await expect(gated).toBeVisible();
  await expect(gated.getByText(/checks/i)).toHaveCount(0);
  // A monitoring screen: nothing there lets the reader act.
  await expect(section.getByRole('button')).toHaveCount(0);
  await checkAccessibility(page);
});

test('A draft, conflicting, closed, merged or auto-merge-off pull request of the tool is not listed', async ({
  page,
}) => {
  await waits(page);
  // GitHub has not said yet whether this one is in conflict: it is shown rather than missed.
  await expect(tool(page, 423)).toBeVisible();
  for (const number of [412, 413, 414, 417, 418]) await expect(tool(page, number), `#${number}`).toHaveCount(0);
});

test('A pull request of the tool approved or sent back on its last commit is not listed', async ({ page }) => {
  await waits(page);
  for (const number of [415, 416]) await expect(tool(page, number), `#${number}`).toHaveCount(0);
});

test('An approval of an earlier commit or by someone else does not end the wait of the tool', async ({ page }) => {
  await waits(page);
  for (const number of [419, 420, 421]) await expect(tool(page, number), `#${number}`).toBeVisible();
});

test('The rule of the tool lists no pull request of another repository', async ({ page }) => {
  const section = await waits(page);
  await expect(section.getByRole('link', { name: 'alpha #431' })).toHaveCount(0);
});

test('A wait of the tool that GitHub does not date is listed without a time', async ({ page }) => {
  await waits(page);
  const item = tool(page, 422);
  await expect(item.getByRole('link')).toBeVisible();
  await expect(item.getByText(/start unknown/i)).toBeVisible();
  await expect(item.locator('time')).toHaveCount(0);
});

// The fake GitHub cannot fail for one repository only: this one starts from the server's answer.
test('A failure to read the tool is said and the other waits are still shown', async ({ page }) => {
  await signIn(page);
  const other = {
    repository: 'alpha',
    number: 5,
    url: 'https://github.com/owner/alpha/pull/5',
    since: '2026-12-29T21:08:00.000Z',
  };
  await page.route('**/api/waits/sync', (route) =>
    route.fulfill({ json: { waits: [other], more: false, toolUnread: true } }),
  );
  await page.reload();
  const section = page.getByRole('region', { name: 'Waiting for your approval' });
  await expect(section.getByRole('link', { name: 'alpha #5' })).toBeVisible();
  await expect(section.getByText(/projects-management could not all be read/)).toBeVisible();
  await checkAccessibility(page);
});
