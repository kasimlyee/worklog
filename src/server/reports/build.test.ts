import { describe, expect, it } from 'vitest';
import { isoDate as d } from '#src/server/domain/calendar.ts';
import { areas, entry, issue, person, planItem, pr, release, reportData } from '#tests/fixtures/report-data.ts';
import { buildReportModel } from './build.ts';
import type { ReportLine, ReportModel, ReportSection } from './model.ts';

const today = d('2026-11-20');

function sectionOf(model: ReportModel, title: string): ReportSection {
  const found = model.sections.find((s) => s.title.startsWith(title));
  if (found === undefined) {
    throw new Error(`No section "${title}" in ${model.sections.map((s) => s.title).join(', ')}`);
  }
  return found;
}

const titles = (model: ReportModel): readonly string[] => model.sections.map((s) => s.title);
const lines = (s: ReportSection): readonly ReportLine[] => s.groups.flatMap((g) => g.lines);
const texts = (s: ReportSection): readonly string[] => lines(s).map((l) => l.text);
const cell = (l: ReportLine | undefined, label: string): string | undefined => l?.cells?.find((c) => c.label === label)?.text;
const summary = (model: ReportModel): Readonly<Record<string, number>> =>
  Object.fromEntries(sectionOf(model, 'Summary').summary.map((item) => [item.label, item.value]));

describe('report header', () => {
  it('R-01: one project and one period', () => {
    const model = buildReportModel(reportData({ kind: 'weekly' }), today);

    expect([model.projectName, model.kind, model.periodStart]).toEqual(['Atlas', 'weekly', '2026-11-09']);
  });

  it('R-03: project, type, period, author and generated date', () => {
    const header = (kind: 'daily' | 'weekly' | 'monthly') => {
      const m = buildReportModel(reportData({ kind }), today);
      return [m.typeLabel, m.periodLabel, m.author, m.generatedLabel];
    };

    expect(header('daily')).toEqual(['Daily report', 'Tuesday 10 Nov 2026', 'Kasim', '20 Nov 2026']);
    expect(header('weekly')).toEqual(['Weekly report', 'Week of 9–13 Nov 2026', 'Kasim', '20 Nov 2026']);
    expect(header('monthly')).toEqual(['Monthly report', 'November 2026', 'Kasim', '20 Nov 2026']);
  });

  it('R-04: carries the report note, or none when blank', () => {
    expect(buildReportModel(reportData({ kind: 'daily', note: '  Short day.  ' }), today).note).toBe('Short day.');
    expect(buildReportModel(reportData({ kind: 'daily', note: '   ' }), today).note).toBeNull();
  });
});

describe('done', () => {
  it('R-05: areas in the project order, things without an area last under General', () => {
    const data = reportData({
      kind: 'daily',
      entries: [entry('general work', { area: null }), entry('api', { area: areas.backend }), entry('ui', { area: areas.frontend })],
    });

    expect(sectionOf(buildReportModel(data, today), 'Done').groups.map((g) => g.title)).toEqual(['Frontend', 'Backend', 'General']);
  });

  it('R-06: each finished thing once — issues fixed, plan items finished, and work tied to neither', () => {
    const fixed = issue('Crash on save', '2026-11-13', '2026-11-11', [person('Grace')], 'medium', { fix: 'Saved in one transaction', area: areas.backend });
    const forTheIssue = planItem('Fix the crash', { completedOn: '2026-11-11', issueId: fixed.id, area: areas.backend });
    const shipped = planItem('Ship login', { completedOn: '2026-11-12', area: areas.backend });
    const data = reportData({
      kind: 'weekly',
      issues: [fixed],
      completedItems: [forTheIssue, shipped],
      entries: [
        entry('Crash on save', { date: '2026-11-11', fixes: [fixed.id], finishes: [forTheIssue.id], area: areas.backend }),
        entry('Ship login\nEmail sign-in with a session that survives a restart.', { date: '2026-11-12', finishes: [shipped.id], area: areas.backend }),
        entry('Tidied the README', { date: '2026-11-13', area: areas.backend }),
      ],
    });

    const done = lines(sectionOf(buildReportModel(data, today), 'Done'));

    expect(done.map((l) => [l.text, l.detail])).toEqual([
      ['Crash on save', 'Saved in one transaction'],
      ['Ship login', 'Email sign-in with a session that survives a restart.'],
      ['Tidied the README', null],
    ]);
  });

  it('R-06: a plan item finished in the period from an older plan still counts as done', () => {
    const old = planItem('Old month goal', { due: '2026-10-30', completedOn: '2026-11-10', horizon: 'month' });
    const data = reportData({ kind: 'weekly', completedItems: [old] });

    expect(texts(sectionOf(buildReportModel(data, today), 'Done'))).toEqual(['Old month goal']);
  });

  it('R-07: pull requests are named with their repository on the work, never as their own lines', () => {
    const shipped = planItem('Ship login', { completedOn: '2026-11-10' });
    const data = reportData({
      kind: 'weekly',
      completedItems: [shipped],
      entries: [
        entry('Ship login', { finishes: [shipped.id], pr: { ...pr(33, 'merged'), repo: 'web' }, morePrs: [{ ...pr(33, 'merged'), id: 'pr-api-33', repo: 'api' }] }),
      ],
    });

    const done = lines(sectionOf(buildReportModel(data, today), 'Done'));

    expect(done.map((l) => l.text)).toEqual(['Ship login']);
    expect(cell(done[0], 'Pull requests')).toBe('api#33, web#33');
  });

  it('BR-46: work that went into two pull requests lists both, and both count as merged', () => {
    const data = reportData({
      kind: 'weekly',
      entries: [entry('login, front and back', { pr: pr(12, 'merged'), morePrs: [{ ...pr(40, 'merged'), repo: 'api' }] })],
    });
    const model = buildReportModel(data, today);

    expect(cell(lines(sectionOf(model, 'Done'))[0], 'Pull requests')).toBe('api#40, app#12');
    expect(summary(model)['PRs merged']).toBe(2);
  });

  it('BR-31: an issue fixed on time is green; a late fix is red and says how late', () => {
    const data = reportData({
      kind: 'weekly',
      issues: [issue('on time', '2026-11-13', '2026-11-12'), issue('late', '2026-11-09', '2026-11-12')],
    });

    const tags = lines(sectionOf(buildReportModel(data, today), 'Done')).map((l) => [l.text, l.tags]);

    expect(tags).toEqual([
      ['late', [{ tone: 'danger', label: 'Fixed 3 days late' }]],
      ['on time', [{ tone: 'success', label: 'Fixed' }]],
    ]);
  });

  it('BR-18: weekly includes Saturday and Sunday work with its date', () => {
    const data = reportData({ kind: 'weekly', entries: [entry('hotfix', { date: '2026-11-14' }), entry('normal', { date: '2026-11-13' })] });

    const done = lines(sectionOf(buildReportModel(data, today), 'Done'));

    expect(done.map((l) => [l.text, cell(l, 'Date')])).toEqual([['normal', 'Fri 13 Nov'], ['hotfix', 'Sat 14 Nov']]);
  });

  it('R-09: people are shown by name on each line', () => {
    const data = reportData({ kind: 'daily', entries: [entry('x', { people: [person('Ali'), person('Grace')] })] });

    expect(lines(sectionOf(buildReportModel(data, today), 'Done'))[0]?.people).toEqual(['Ali', 'Grace']);
  });
});

describe('open work', () => {
  it('R-11: each unfinished thing appears once — blocked, else overdue, else in progress', () => {
    const lateIssue = issue('Late issue', '2026-11-02');
    const data = reportData({
      kind: 'weekly',
      issues: [lateIssue, issue('Covered issue', '2026-11-02')],
      planItems: [
        planItem('Moving', { due: '2026-11-13', status: 'in_progress' }),
        planItem('Stuck and late', { due: '2026-11-03', status: 'blocked' }),
        planItem('Just planned', { due: '2026-11-13' }),
      ],
      overdueItems: [planItem('Late item', { due: '2026-11-04', status: 'in_progress' })],
    });
    const covering = planItem('Work on the covered issue', { due: '2026-11-13', status: 'in_progress', issueId: data.issues[1]?.id ?? null });
    const model = buildReportModel({ ...data, planItems: [...data.planItems, covering] }, today);

    expect(texts(sectionOf(model, 'In progress'))).toEqual(['Moving', 'Work on the covered issue']);
    expect(texts(sectionOf(model, 'Blocked'))).toEqual(['Stuck and late']);
    expect(texts(sectionOf(model, 'Overdue'))).toEqual(['Late issue', 'Late item']);
  });

  it('R-10: one status per line; priority has its own column', () => {
    const data = reportData({ kind: 'weekly', issues: [issue('Urgent and late', '2026-11-02', null, [person('Grace')], 'urgent')] });

    const [late] = lines(sectionOf(buildReportModel(data, today), 'Overdue'));

    expect(late?.tags).toEqual([{ tone: 'danger', label: '13 days overdue' }]);
    expect(cell(late, 'Priority')).toBe('Urgent');
  });

  it('R-12: daily and weekly name the five most overdue and give the total; monthly names all', () => {
    const late = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((t, i) => issue(t, `2026-10-0${String(i + 1)}`));

    const weekly = buildReportModel(reportData({ kind: 'weekly', issues: late }), today);
    const monthly = buildReportModel(reportData({ kind: 'monthly', issues: late }), today);

    expect(sectionOf(weekly, 'Overdue').title).toBe('Overdue (7, oldest 5 shown)');
    expect(texts(sectionOf(weekly, 'Overdue'))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(sectionOf(monthly, 'Overdue').title).toBe('Overdue');
    expect(texts(sectionOf(monthly, 'Overdue'))).toHaveLength(7);
  });
});

describe('sections', () => {
  it('R-11: sections come in the order of the spec; the month adds week by week', () => {
    const shipped = release('1.2.0', '2026-11-12', [pr(4, 'merged')]);
    const everything = {
      entries: [entry('work', { date: '2026-11-10' })],
      releases: [shipped],
      planItems: [planItem('moving', { due: '2026-11-30', status: 'in_progress' }), planItem('stuck', { due: '2026-11-30', status: 'blocked' })],
      issues: [issue('late', '2026-11-02')],
    } as const;

    expect(titles(buildReportModel(reportData({ kind: 'weekly', ...everything }), today))).toEqual([
      'Summary', 'Done', 'In progress', 'Blocked', 'Overdue', 'Releases', 'Per person',
    ]);
    expect(titles(buildReportModel(reportData({ kind: 'monthly', ...everything }), today))).toEqual([
      'Summary', 'Done', 'Week by week', 'In progress', 'Blocked', 'Overdue', 'Releases', 'Per person',
    ]);
  });

  it('R-13: the summary counts done, in progress, blocked, overdue and PRs merged; releases only when there were any', () => {
    const data = reportData({
      kind: 'weekly',
      entries: [entry('a', { pr: pr(1, 'merged') }), entry('b', { pr: pr(2, 'open') })],
      planItems: [planItem('moving', { due: '2026-11-13', status: 'in_progress' })],
      issues: [issue('late', '2026-11-02')],
    });

    expect(summary(buildReportModel(data, today))).toEqual({ Done: 2, 'In progress': 1, Blocked: 0, Overdue: 1, 'PRs merged': 1 });
    expect(summary(buildReportModel({ ...data, releases: [release('1.0.0', '2026-11-12')] }, today))['Releases']).toBe(1);
  });

  it('BR-58: the summary counts bugs fixed and features done when GitHub gave their kinds, and nothing extra otherwise', () => {
    const data = reportData({
      kind: 'weekly',
      entries: [entry('feat: wallet quotes', { pr: pr(1, 'merged'), kind: 'feature' }), entry('chore: runner', { pr: pr(2, 'merged'), kind: 'task' })],
      issues: [issue('chat crash', '2026-11-20', '2026-11-11', undefined, 'high', { kind: 'bug' }), issue('typo', '2026-11-20', '2026-11-11')],
    });

    expect(summary(buildReportModel(data, today))).toMatchObject({ Done: 4, 'Bugs fixed': 1, Features: 1 });
    expect(summary(buildReportModel(reportData({ kind: 'weekly', entries: [entry('a')] }), today))).not.toHaveProperty('Bugs fixed');
  });

  it('R-09: per person counts what each person finished, has in progress, is blocked on and is late with', () => {
    const data = reportData({
      kind: 'weekly',
      entries: [entry('a', { people: [person('Ali')] }), entry('b', { people: [person('Ali'), person('Grace')] })],
      planItems: [planItem('stuck', { due: '2026-11-13', status: 'blocked', assignees: [person('Grace')] })],
      issues: [issue('late', '2026-11-02', null, [person('Grace')])],
    });

    const people = lines(sectionOf(buildReportModel(data, today), 'Per person'));

    expect(people.map((l) => [l.text, ...['Done', 'In progress', 'Blocked', 'Overdue'].map((label) => cell(l, label))])).toEqual([
      ['Ali', '2', '0', '0', '0'],
      ['Grace', '1', '0', '1', '1'],
    ]);
  });

  it('§7.4: week by week counts what was done and merged in each week up to today', () => {
    const data = reportData({
      kind: 'monthly',
      asOf: d('2026-11-20'),
      entries: [entry('a', { date: '2026-11-03', pr: pr(1, 'merged') }), entry('b', { date: '2026-11-17', people: [person('Ali')] })],
    });

    const weeks = lines(sectionOf(buildReportModel(data, today), 'Week by week'));

    expect(weeks.map((l) => [l.text, cell(l, 'Done'), cell(l, 'PRs merged'), l.people])).toEqual([
      ['1 Nov 2026', '0', '0', []],
      ['2–8 Nov 2026', '1', '1', ['Grace']],
      ['9–15 Nov 2026', '0', '0', []],
      ['16–20 Nov 2026', '1', '0', ['Ali']],
    ]);
  });

  it('§7.2: releases released in the period, with their pull requests', () => {
    const data = reportData({ kind: 'daily', releases: [release('1.2.0', '2026-11-10', [pr(4, 'merged'), pr(7, 'merged')])] });

    const [line] = lines(sectionOf(buildReportModel(data, today), 'Releases'));

    expect([line?.text, line?.detail, line?.tags]).toEqual(['1.2.0', '10 Nov 2026 · app#4, app#7', [{ tone: 'success', label: 'Released' }]]);
  });
});

describe('empty content', () => {
  it('R-08: sections with no content are omitted', () => {
    const data = reportData({ kind: 'weekly', entries: [entry('only work')] });

    expect(titles(buildReportModel(data, today))).toEqual(['Summary', 'Done', 'Per person']);
  });

  it('R-08: a report with no content at all has no sections', () => {
    for (const kind of ['daily', 'weekly', 'monthly'] as const) {
      expect(buildReportModel(reportData({ kind }), today).sections).toEqual([]);
    }
  });
});
