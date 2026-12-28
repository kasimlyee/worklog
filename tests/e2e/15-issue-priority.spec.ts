import { anIssue } from '#tests/fixtures/builders.ts';
import { addDays, appToday } from './support/dates.ts';
import { e2eDb, expect, test } from './support/fixtures.ts';
import { seedProject } from './support/seed.ts';

/* BR-37: priority makes an issue urgent before its deadline. */

test('BR-37, BR-27: an urgent issue with a description appears under Urgent long before its deadline', async ({ signedIn: page }) => {
  const { projectId } = await seedProject();
  const issue = await anIssue(e2eDb(), projectId, {
    title: 'Payments failing for some users',
    priority: 'urgent',
    description: 'Mobile Money deposits time out.\nAffects about 1 in 10 users.',
    assignedOn: appToday(),
    deadline: addDays(appToday(), 30),
  });
  await page.goto(`/projects/${projectId}/issues/${issue.id}`);
  await expect(page.locator('[data-tone="danger"]:visible').filter({ hasText: 'Urgent' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Summary' }).getByText(/Mobile Money deposits time out\.\s+Affects about 1 in 10 users\./)).toBeVisible();

  await page.getByRole('navigation', { name: 'Project' }).getByRole('link', { name: 'Dashboard' }).click();
  const urgent = page.getByRole('region', { name: 'Urgent' });
  await expect(urgent.getByRole('link', { name: 'Payments failing for some users' })).toBeVisible();

  await page.goto(`/projects/${projectId}/issues?priority=low`);
  await expect(page.getByText('No issues.').first()).toBeVisible();
});
