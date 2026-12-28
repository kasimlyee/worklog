import type { Page } from '@playwright/test';
import { anIssue } from '#tests/fixtures/builders.ts';
import { addDays, appToday, nextWorkingDay, previousWorkingDay } from './support/dates.ts';
import { e2eDb, expect, test } from './support/fixtures.ts';
import { seedProject } from './support/seed.ts';

/* Journey 6: due soon is yellow; resolving late is red "late", on time is green. BR-44: resolving is logging the fix. */

/** From the issue page: "Log work on this", fill Issue / Cause / Fix, tick "This fixes it". */
async function logTheFix(page: Page, title: string): Promise<void> {
  await page.getByRole('link', { name: 'Log work on this' }).click();
  const form = page.getByRole('form', { name: 'Quick log' });
  await expect(form.getByLabel(title, { exact: true })).toBeChecked();
  await expect(form.getByLabel(`Issue — ${title}`)).toBeInViewport();
  // Ticked: its notes are shown.
  await form.getByLabel(`Issue — ${title}`).fill('It broke');
  await form.getByLabel(`Cause — ${title}`).fill('A stale cache');
  await form.getByLabel(`Fix — ${title}`).fill('Cleared it on deploy');
  await form.getByLabel(new RegExp(`This fixes it — ${title}`)).check();
  await form.getByLabel('What was done').fill(`Fixed ${title}`);
  await form.getByLabel('Grace').check();
  await form.getByRole('button', { name: 'Log work' }).click();
  await expect(form.getByRole('status')).toHaveText('Work logged.');
  await page.reload();
}

/** Issues arrive from GitHub (BR-63 reports, then the sync): seed one and open it. */
async function createIssue(page: Page, projectId: string, title: string, assignedOn: string, deadline: string): Promise<void> {
  const issue = await anIssue(e2eDb(), projectId, { title, externalUrl: 'https://github.com/acme/app/issues/1', assignedOn, deadline });
  await page.goto(`/projects/${projectId}/issues/${issue.id}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

test('BR-31: due soon is yellow, then resolving it on time is green', async ({ signedIn: page }) => {
  const { projectId } = await seedProject();
  const today = appToday();

  await createIssue(page, projectId, 'Crash on save', today, nextWorkingDay(today));
  await expect(page.locator('[data-tone="warning"]').filter({ hasText: /Due/ })).toBeVisible();

  // BR-44: no resolving on the issue itself.
  await expect(page.getByRole('button', { name: 'Resolve issue' })).toHaveCount(0);
  await logTheFix(page, 'Crash on save');
  await expect(page.locator('[data-tone="success"]').filter({ hasText: 'Resolved on time' }).first()).toBeVisible();

  // The history shows the cause and fix from the log.
  const history = page.getByRole('region', { name: 'How it was resolved' });
  await expect(history.getByText('A stale cache').first()).toBeVisible();
  await expect(history.getByText('Cleared it on deploy').first()).toBeVisible();
});

test('BR-31: resolving after the deadline is red and says how late', async ({ signedIn: page }) => {
  const { projectId } = await seedProject();
  const today = appToday();
  const deadline = previousWorkingDay(previousWorkingDay(today));

  await createIssue(page, projectId, 'Slow export', addDays(deadline, -3), deadline);
  await expect(page.locator('[data-tone="danger"]').filter({ hasText: /overdue/ }).first()).toBeVisible();

  await logTheFix(page, 'Slow export');
  await expect(page.locator('[data-tone="danger"]').filter({ hasText: /Resolved \d+ days? late/ }).first()).toBeVisible();

  // BR-29: reopening clears the resolution.
  await page.getByRole('button', { name: 'Reopen issue' }).click();
  await expect(page.getByRole('button', { name: 'Mark in progress' })).toBeVisible();
});

test('BR-44: closing an issue from the log needs only the tick; the fix is optional', async ({ signedIn: page }) => {
  const { projectId } = await seedProject();
  const today = appToday();
  await createIssue(page, projectId, 'Typo on pricing', today, addDays(today, 7));

  await page.getByRole('link', { name: 'Log work on this' }).click();
  const form = page.getByRole('form', { name: 'Quick log' });
  // The panel scrolls into view smoothly: wait for it to settle before clicking inside it.
  await expect(form.getByLabel('Typo on pricing', { exact: true })).toBeChecked();
  await expect(form.getByLabel(/This fixes it — Typo on pricing/)).toBeInViewport();
  await form.getByLabel(/This fixes it — Typo on pricing/).check();
  await form.getByLabel('What was done').fill('Fixed the typo');
  await form.getByLabel('Grace').check();
  await form.getByRole('button', { name: 'Log work' }).click();

  await expect(form.getByRole('status')).toHaveText('Work logged.');
  await page.reload();
  await expect(page.locator('[data-tone="success"]').filter({ hasText: 'Resolved on time' }).first()).toBeVisible();
});
