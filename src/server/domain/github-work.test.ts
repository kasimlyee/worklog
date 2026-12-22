import { describe, expect, it } from 'vitest';
import { isoDate } from './calendar.ts';
import {
  closingRefs, dayOf, deadlineOf, isPromotion, issueKey, issueRefFromUrl, kindOfIssueType, kindOfTitle, missingFor, planStatusOf, priorityOf,
  pullRequestNumbersIn, releaseVersion, scheduleOf, summaryOf, workNotesOf, type ProjectFields,
} from './github-work.ts';

const fields = (overrides: Partial<ProjectFields> = {}): ProjectFields => ({
  status: null, area: null, priority: null, startDate: null, targetDate: null, week: null, ...overrides,
});

describe('github work', () => {
  it('BR-53: keeps the first paragraph of a body as plain text, without comments or headings', () => {
    expect(summaryOf('<!-- template -->\n## Context\n\nThe  upload\nstalls on 3G.\n\nMore detail.')).toBe('The upload stalls on 3G.');
    expect(summaryOf('')).toBe('');
    expect(summaryOf('x'.repeat(2500))).toHaveLength(2000);
  });

  it('BR-55: finds the issues a pull request says it finishes, here and in other repositories', () => {
    const refs = closingRefs('Fixes #12\ncloses Syntrix-Tech-Ltd/Nestly-Admin#77. Resolved: #3, see #4, fixed #12', 'acme', 'app');
    expect(refs.map(issueKey)).toEqual(['acme/app#12', 'syntrix-tech-ltd/nestly-admin#77', 'acme/app#3']);
    expect(issueRefFromUrl('https://github.com/acme/app/issues/9')).toEqual({ owner: 'acme', repo: 'app', number: 9 });
    expect(issueRefFromUrl('https://github.com/acme/app/pull/9')).toBeNull();
  });

  it('BR-44: reads the Issue, Cause and Fix lines of a pull request, bold or not', () => {
    expect(workNotesOf('Fixes #1\n\n**Issue:** uploads stall\nCause: no retry\n- **Fix:** retry 3 times')).toEqual({
      summary: 'uploads stall',
      cause: 'no retry',
      fix: 'retry 3 times',
    });
    expect(workNotesOf('Fixes #1\n\n**Issue:**\n**Cause:**\n**Fix:**')).toEqual({ summary: '', cause: '', fix: '' });
  });

  it('BR-55: a merge between long-lived branches or a release-please PR is a release, not work', () => {
    expect(isPromotion({ headRef: 'dev' })).toBe(true);
    expect(isPromotion({ headRef: 'release-please--branches--main' })).toBe(true);
    expect(isPromotion({ headRef: 'fix/upload-retry' })).toBe(false);
  });

  it('BR-01: dates a merge by the day in the app time zone', () => {
    expect(dayOf('2026-12-18T22:30:00Z', 'Africa/Kampala')).toBe('2026-12-19');
  });

  it('BR-54: the deadline is the Target date, else the Friday of the Week', () => {
    expect(deadlineOf(fields({ targetDate: isoDate('2026-12-23'), week: isoDate('2026-12-21') }))).toBe('2026-12-23');
    expect(deadlineOf(fields({ week: isoDate('2026-12-21') }))).toBe('2026-12-25');
    expect(deadlineOf(fields())).toBeNull();
    expect(missingFor({ assignees: [], fields: fields() })).toEqual(['an assignee', 'a Target date or Week']);
    expect(missingFor({ assignees: ['ali'], fields: fields({ week: isoDate('2026-12-21') }) })).toEqual([]);
  });

  it('BR-37, BR-53: priority and plan status come from the project fields', () => {
    expect(priorityOf(fields({ priority: 'Urgent' }))).toBe('urgent');
    expect(priorityOf(fields({ priority: 'Whenever' }))).toBe('medium');
    expect(planStatusOf(fields({ status: 'In Progress' }))).toBe('in_progress');
    expect(planStatusOf(fields({ status: 'Blocked' }))).toBe('blocked');
    expect(planStatusOf(fields({ status: 'Done' }))).toBe('planned');
  });

  it('BR-53: a Week puts the issue on that week, a Target date alone on that day', () => {
    expect(scheduleOf(fields({ week: isoDate('2026-12-21'), targetDate: isoDate('2026-12-23') }))).toEqual({
      horizon: 'week', periodStart: '2026-12-21', dueDate: '2026-12-23',
    });
    expect(scheduleOf(fields({ week: isoDate('2026-12-21'), targetDate: isoDate('2027-01-05') }))).toEqual({
      horizon: 'week', periodStart: '2026-12-21', dueDate: '2026-12-25',
    });
    expect(scheduleOf(fields({ targetDate: isoDate('2026-12-22') }))).toEqual({ horizon: 'day', periodStart: '2026-12-22', dueDate: '2026-12-22' });
    expect(scheduleOf(fields({ targetDate: isoDate('2026-12-26') }))).toEqual({ horizon: 'week', periodStart: '2026-12-21', dueDate: '2026-12-25' });
    expect(scheduleOf(fields())).toBeNull();
  });
  it('BR-58: the kind of work comes from the issue type, or from a pull request title', () => {
    expect(['Bug', ' feature ', 'TASK', 'Epic', null].map(kindOfIssueType)).toEqual(['bug', 'feature', 'task', null, null]);
    expect(['feat: x', 'feat(admin)!: x', 'fix: x', 'perf(api): x', 'chore: x', 'docs: x', 'Update README'].map(kindOfTitle))
      .toEqual(['feature', 'feature', 'bug', 'bug', 'task', 'task', 'task']);
  });

  it('BR-59: a release names its repository and tag, and lists the pull requests its notes link in that repository', () => {
    const notes = [
      '* wallet quotes ([#178](https://github.com/acme/app/issues/178)) ([c90b456](https://github.com/acme/app/commit/c90b456))',
      '* chat (https://github.com/acme/app/pull/182)',
      '* other repo (https://github.com/acme/web/pull/9)',
      '* plain (#190)',
    ].join('\n');
    expect(pullRequestNumbersIn(notes, 'acme', 'app')).toEqual([178, 182, 190]);
    expect(pullRequestNumbersIn('', 'acme', 'app')).toEqual([]);
    expect(releaseVersion('nestly_server', 'v2.1.0')).toBe('nestly_server v2.1.0');
  });
});
