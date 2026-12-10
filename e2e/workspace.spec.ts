import { expect, test } from '@playwright/test';

const PASSWORD = 'correct horse 2026';
const stamp = Date.now().toString(36);

test('a company signs up, invites a colleague, who joins as a Viewer and sees no Administration', async ({ page, browser }) => {
  await page.goto('/sign-up');
  await page.getByLabel('Company or association').fill(`Park Avenue ${stamp}`);
  await page.getByLabel('Your name').fill('Priya R');
  await page.getByLabel('Work email').fill(`priya-${stamp}@example.com`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible();
  await expect(page.getByText(`Park Avenue ${stamp}`).first()).toBeVisible();

  await page.goto('/admin/users');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  const viewerEmail = `arun-${stamp}@example.com`;
  await page.getByLabel('Email').fill(viewerEmail);
  await page.getByText('Viewer', { exact: true }).click();
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`Invitation sent to ${viewerEmail}`)).toBeVisible();
  await expect(page.getByRole('cell', { name: viewerEmail })).toBeVisible();
  await page.screenshot({ path: 'test-results/users.png', fullPage: true });

  await page.goto('/admin/roles');
  await expect(page.getByText('Document manager')).toBeVisible();
  await page.screenshot({ path: 'test-results/roles.png', fullPage: true });

  // The invitation link comes from the (development) log; here we ask the test hook instead.
  const token = await (await page.request.get(`/api/test/last-invite?email=${encodeURIComponent(viewerEmail)}`)).text();
  const other = await (await browser.newContext()).newPage();
  await other.goto(`/invite/${token}`);
  await other.getByLabel('Your name').fill('Arun K');
  await other.getByLabel('Password').fill(PASSWORD);
  await other.getByRole('button', { name: /Join/ }).click();
  await expect(other.getByRole('heading', { name: 'Documents' })).toBeVisible();
  await expect(other.getByText('Administration')).toHaveCount(0);
  await other.screenshot({ path: 'test-results/viewer.png', fullPage: true });
});
