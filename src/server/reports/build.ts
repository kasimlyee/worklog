import type { PrState, WorkKind } from '#src/server/db/types.ts';
import { addDays, formatDate, formatShortDate, isoWeek, rangeLabel, weekStart, type IsoDate } from '#src/server/domain/calendar.ts';
import { issueDeadline, openDeadline, overdueCutoff } from '#src/server/domain/deadlines.ts';
import { reportPeriodLabel } from '#src/server/domain/report-periods.ts';
import { summarizeEntry } from '#src/lib/entry-text.ts';
import type { EntryRow, NamedRef } from '#src/server/repositories/entries.ts';
import type { ReportIssueRow, ReportPlanItemRow } from '#src/server/repositories/reports.ts';
import type { ReportData } from './load.ts';
import type { ReportColumn, ReportGroup, ReportLine, ReportModel, ReportSection, StatusTag } from './model.ts';

/*
 * Product spec §7: a report says what was finished, what is still moving, what is stuck and
 * what is late — each thing once, in plain lines, by area.
 */

/* ------------------------------------------------------------- primitives */

function line(text: string, options: Partial<Omit<ReportLine, 'text'>> = {}): ReportLine {
  return { text, tags: [], detail: null, people: [], children: [], ...options };
}

function section(title: string, groups: readonly ReportGroup[], summary: ReportSection['summary'] = []): ReportSection {
  return { title, summary, groups: groups.filter((group) => group.lines.length > 0) };
}

/** R-08: a section is shown only if it has something to show. */
function hasContent(candidate: ReportSection): boolean {
  return candidate.groups.length > 0 || candidate.summary.some((item) => item.value > 0);
}

const names = (people: readonly NamedRef[]): readonly string[] => people.map((person) => person.name);

/* ------------------------------------------------------------------ tags */

const doneTag: StatusTag = { tone: 'success', label: 'Done' };
const releasedTag: StatusTag = { tone: 'success', label: 'Released' };

/** BR-31: an issue fixed on time is green; a late fix is red and says by how much. */
function fixedTag(issue: ReportIssueRow): StatusTag {
  const state = issueDeadline(issue, issue.resolvedOn ?? issue.deadline);
  return state.state === 'on_time' ? { tone: 'success', label: 'Fixed' } : { tone: 'danger', label: state.label.replace('Resolved', 'Fixed') };
}

/** BR-37: only high and urgent are worth naming in a report. */
function priorityText(issue: ReportIssueRow | null): string {
  return issue?.priority === 'urgent' ? 'Urgent' : issue?.priority === 'high' ? 'High' : '';
}

/** Sorts by the first key, then the second when the first ties. */
const thenBy = (first: number, second: number): number => (first !== 0 ? first : second);

/* ------------------------------------------------------------ pull requests */

type PrRef = { readonly id: string; readonly repo: string; readonly number: number; readonly state: PrState };

/** R-07: a pull request is named with its repository, so #33 of two repos stay apart. */
const prLabel = (pr: PrRef): string => `${pr.repo}#${String(pr.number)}`;

function prList(prs: Iterable<PrRef>): string {
  const unique = new Map<string, PrRef>();
  for (const pr of prs) {
    unique.set(pr.id, pr);
  }
  return [...unique.values()]
    .sort((a, b) => thenBy(a.repo.localeCompare(b.repo), a.number - b.number))
    .map(prLabel)
    .join(', ');
}

/* ------------------------------------------------------------------ done */

/** One finished thing: a plan item, an issue, or logged work tied to neither (R-06). */
type DoneThing = {
  readonly title: string;
  readonly detail: string | null;
  readonly areaId: string | null;
  readonly date: IsoDate;
  readonly tag: StatusTag;
  readonly people: readonly string[];
  readonly prs: readonly PrRef[];
  /** BR-58: bug, feature or task when GitHub says so. */
  readonly kind: WorkKind | null;
};

/** "What was done" from the entry that finished an item: its text after a first line that only repeats the title. */
function doneText(entry: EntryRow | undefined, title: string): string | null {
  if (entry === undefined) {
    return null;
  }
  const [first = '', ...rest] = entry.description.replace(/\r/g, '').split('\n');
  const text = (first.trim() === title.trim() ? rest.join(' ') : entry.description).replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}

function finishedThings(data: ReportData): readonly DoneThing[] {
  const entriesFor = (pick: (entry: EntryRow) => boolean): readonly EntryRow[] => data.entries.filter(pick);
  const prsOf = (entries: readonly EntryRow[]): readonly PrRef[] => entries.flatMap((entry) => entry.pullRequests);
  const resolved = resolvedIssues(data);
  const resolvedIds = new Set(resolved.map((issue) => issue.id));

  const issues = resolved.map((issue): DoneThing => {
    const entries = entriesFor((entry) => entry.issues.some((link) => link.id === issue.id));
    return {
      title: issue.title,
      detail: issue.fix === null || issue.fix === '' ? null : issue.fix,
      areaId: issue.areaId,
      // Checked by resolvedIssues: resolved inside the period.
      date: issue.resolvedOn ?? data.range.to,
      tag: fixedTag(issue),
      people: names(issue.assignees),
      prs: prsOf(entries),
      kind: issue.kind,
    };
  });
  // A plan item that worked on an issue fixed in the period is that issue: shown once (R-06).
  const items = data.completedItems
    .filter((item) => item.issueId === null || !resolvedIds.has(item.issueId))
    .map((item): DoneThing => {
      const entries = entriesFor((entry) => entry.planItems.some((link) => link.id === item.id));
      const finishing = entries.findLast((entry) => entry.planItems.some((link) => link.id === item.id && link.completes));
      return {
        title: item.title,
        detail: doneText(finishing, item.title),
        areaId: item.areaId,
        date: item.completedOn ?? data.range.to,
        tag: doneTag,
        people: names(item.assignees),
        prs: prsOf(entries),
        kind: null,
      };
    });
  const loose = entriesFor((entry) => entry.planItems.length === 0 && entry.issues.length === 0).map((entry): DoneThing => {
    const headline = summarizeEntry(entry.description).headline;
    const rest = entry.description.replace(/\s+/g, ' ').trim();
    return {
      title: headline,
      detail: rest === headline ? null : rest,
      areaId: entry.areaId,
      date: entry.workDate,
      tag: doneTag,
      people: names(entry.people),
      prs: entry.pullRequests,
      kind: entry.kind,
    };
  });
  return [...issues, ...items, ...loose].sort((a, b) => thenBy(a.date.localeCompare(b.date), a.title.localeCompare(b.title)));
}

/** R-05: one group per area in the project's order, then "General" for things without one. */
function byArea<T extends { readonly areaId: string | null }>(data: ReportData, things: readonly T[]): readonly { readonly title: string; readonly things: readonly T[] }[] {
  const known = new Set(data.areas.map((area) => area.id));
  return [
    ...data.areas.map((area) => ({ title: area.name, things: things.filter((thing) => thing.areaId === area.id) })),
    { title: 'General', things: things.filter((thing) => thing.areaId === null || !known.has(thing.areaId)) },
  ].filter((group) => group.things.length > 0);
}

function doneSection(data: ReportData, done: readonly DoneThing[]): ReportSection {
  const daily = data.kind === 'daily';
  const columns: readonly ReportColumn[] = [
    { label: 'Work', from: 'text', withDetail: true },
    ...(daily ? [] : [{ label: 'Date', from: { cell: 'Date' } } as const]),
    { label: 'Pull requests', from: { cell: 'Pull requests' } },
    { label: 'Status', from: 'tags' },
    { label: 'People', from: 'people' },
  ];
  return section(
    'Done',
    byArea(data, done).map((group) => ({
      title: group.title,
      columns,
      lines: group.things.map((thing) =>
        line(thing.title, {
          detail: thing.detail,
          tags: [thing.tag],
          people: thing.people,
          cells: [
            { label: 'Date', text: formatShortDate(thing.date) },
            { label: 'Pull requests', text: prList(thing.prs) },
          ],
        }),
      ),
    })),
  );
}

/* ------------------------------------------------------------- open work */

/** Something not finished: a plan item, or an issue with no plan item for it. */
type OpenThing = {
  readonly title: string;
  readonly kind: 'Plan item' | 'Issue';
  readonly areaId: string | null;
  readonly due: IsoDate;
  readonly issue: ReportIssueRow | null;
  readonly people: readonly string[];
};

const fromItem = (item: ReportPlanItemRow, issues: ReadonlyMap<string, ReportIssueRow>): OpenThing => ({
  title: item.title,
  kind: 'Plan item',
  areaId: item.areaId,
  due: item.dueDate,
  issue: item.issueId === null ? null : (issues.get(item.issueId) ?? null),
  people: names(item.assignees),
});

const fromIssue = (issue: ReportIssueRow): OpenThing => ({
  title: issue.title,
  kind: 'Issue',
  areaId: issue.areaId,
  due: issue.deadline,
  issue,
  people: names(issue.assignees),
});

function isOpenAt(resolvedOn: IsoDate | null, asOf: IsoDate): boolean {
  return resolvedOn === null || resolvedOn > asOf;
}

function resolvedIssues(data: ReportData): readonly ReportIssueRow[] {
  return data.issues.filter((issue) => issue.resolvedOn !== null && issue.resolvedOn >= data.range.from && issue.resolvedOn <= data.range.to);
}

/**
 * R-11: each unfinished thing goes in one place — Blocked if it is blocked, else Overdue if
 * it is late, else In progress if someone is on it. A plan item stands for the issue it works on.
 */
function openWork(data: ReportData): { readonly inProgress: readonly OpenThing[]; readonly blocked: readonly OpenThing[]; readonly overdue: readonly OpenThing[] } {
  const issues = new Map(data.issues.map((issue) => [issue.id, issue]));
  const unfinished = (item: ReportPlanItemRow): boolean => item.completedOn === null || item.completedOn > data.range.to;
  const items = new Map<string, ReportPlanItemRow>();
  for (const item of [...data.planItems, ...data.overdueItems]) {
    if (unfinished(item)) {
      items.set(item.id, item);
    }
  }
  const all = [...items.values()];
  const blocked = all.filter((item) => item.status === 'blocked');
  const cutoff = overdueCutoff(data.asOf);
  const lateItems = all.filter((item) => item.status !== 'blocked' && item.dueDate < cutoff);
  const covered = new Set(all.flatMap((item) => (item.issueId === null ? [] : [item.issueId])));
  const lateIssues = data.issues.filter((issue) => isOpenAt(issue.resolvedOn, data.asOf) && issue.deadline < cutoff && !covered.has(issue.id));
  const late = new Set(lateItems.map((item) => item.id));
  const inProgress = all.filter((item) => item.status === 'in_progress' && !late.has(item.id));
  const byDue = (a: OpenThing, b: OpenThing): number => thenBy(a.due.localeCompare(b.due), a.title.localeCompare(b.title));
  return {
    inProgress: inProgress.map((item) => fromItem(item, issues)).sort(byDue),
    blocked: blocked.map((item) => fromItem(item, issues)).sort(byDue),
    overdue: [...lateItems.map((item) => fromItem(item, issues)), ...lateIssues.map(fromIssue)].sort(byDue),
  };
}

const areaName = (data: ReportData, areaId: string | null): string => data.areas.find((area) => area.id === areaId)?.name ?? 'General';

const openColumns: readonly ReportColumn[] = [
  { label: 'Work', from: 'text', withDetail: true },
  { label: 'Area', from: { cell: 'Area' } },
  { label: 'Due', from: { cell: 'Due' } },
  { label: 'Priority', from: { cell: 'Priority' } },
  { label: 'Status', from: 'tags' },
  { label: 'People', from: 'people' },
];

function openLine(data: ReportData, thing: OpenThing, tag: StatusTag | null): ReportLine {
  return line(thing.title, {
    detail: thing.kind === 'Issue' ? 'Issue' : null,
    tags: tag === null ? [] : [tag],
    people: thing.people,
    cells: [
      { label: 'Area', text: areaName(data, thing.areaId) },
      { label: 'Due', text: formatShortDate(thing.due) },
      { label: 'Priority', text: priorityText(thing.issue) },
    ],
  });
}

/** R-12: daily and weekly reports name the five most overdue and count the rest; monthly names all. */
const overdueShown = 5;

function openSections(data: ReportData, open: ReturnType<typeof openWork>): readonly ReportSection[] {
  const overdue = data.kind === 'monthly' ? open.overdue : open.overdue.slice(0, overdueShown);
  const more = open.overdue.length - overdue.length;
  return [
    section('In progress', [{ title: null, columns: openColumns, lines: open.inProgress.map((thing) => openLine(data, thing, null)) }]),
    section('Blocked', [{ title: null, columns: openColumns, lines: open.blocked.map((thing) => openLine(data, thing, null)) }]),
    section(more > 0 ? `Overdue (${String(open.overdue.length)}, oldest ${String(overdue.length)} shown)` : 'Overdue', [
      {
        title: null,
        columns: openColumns,
        lines: overdue.map((thing) => openLine(data, thing, { tone: 'danger', label: openDeadline(thing.due, data.asOf).label })),
      },
    ]),
  ];
}

/* ------------------------------------------------------------- the rest */

function releasesSection(data: ReportData): ReportSection {
  return section('Releases', [
    {
      title: null,
      lines: data.releases.map((release) => {
        const parts = [release.releasedOn === null ? '' : formatDate(release.releasedOn), prList(release.pullRequests)].filter((part) => part !== '');
        return line(release.version, { tags: [releasedTag], detail: parts.length === 0 ? null : parts.join(' · ') });
      }),
    },
  ]);
}

function mergedPrCount(data: ReportData): number {
  const merged = new Set<string>();
  for (const entry of data.entries) {
    for (const pr of entry.pullRequests) {
      if (pr.state === 'merged') {
        merged.add(pr.id);
      }
    }
  }
  return merged.size;
}

/** R-13: the key numbers. */
function kindCounts(done: readonly DoneThing[]): ReportSection['summary'] {
  const count = (kind: WorkKind): number => done.filter((thing) => thing.kind === kind).length;
  return [
    { label: 'Bugs fixed', value: count('bug') },
    { label: 'Features', value: count('feature') },
  ].filter((item) => item.value > 0);
}

function summarySection(data: ReportData, done: readonly DoneThing[], open: ReturnType<typeof openWork>): ReportSection {
  return section(
    'Summary',
    [],
    [
      { label: 'Done', value: done.length },
      // BR-58: shown only when GitHub gave kinds, so hand-written projects read as before.
      ...kindCounts(done),
      { label: 'In progress', value: open.inProgress.length },
      { label: 'Blocked', value: open.blocked.length },
      { label: 'Overdue', value: open.overdue.length },
      { label: 'PRs merged', value: mergedPrCount(data) },
      ...(data.releases.length > 0 ? [{ label: 'Releases', value: data.releases.length }] : []),
    ],
  );
}

/** R-09: per person — what they finished, have on the go, are stuck on and are late with. */
function perPersonSection(done: readonly DoneThing[], open: ReturnType<typeof openWork>): ReportSection {
  type Tally = { done: number; inProgress: number; blocked: number; overdue: number };
  const tallies = new Map<string, Tally>();
  const add = (people: readonly string[], key: keyof Tally): void => {
    for (const name of people) {
      const tally = tallies.get(name) ?? { done: 0, inProgress: 0, blocked: 0, overdue: 0 };
      tally[key] += 1;
      tallies.set(name, tally);
    }
  };
  done.forEach((thing) => { add(thing.people, 'done'); });
  open.inProgress.forEach((thing) => { add(thing.people, 'inProgress'); });
  open.blocked.forEach((thing) => { add(thing.people, 'blocked'); });
  open.overdue.forEach((thing) => { add(thing.people, 'overdue'); });
  const lines = [...tallies.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, t]) =>
      line(name, {
        cells: [
          { label: 'Done', text: String(t.done) },
          { label: 'In progress', text: String(t.inProgress) },
          { label: 'Blocked', text: String(t.blocked) },
          { label: 'Overdue', text: String(t.overdue) },
        ],
      }),
    );
  return section('Per person', [
    {
      title: null,
      lines,
      columns: [
        { label: 'Person', from: 'text' },
        { label: 'Done', from: { cell: 'Done' } },
        { label: 'In progress', from: { cell: 'In progress' } },
        { label: 'Blocked', from: { cell: 'Blocked' } },
        { label: 'Overdue', from: { cell: 'Overdue' } },
      ],
    },
  ]);
}

/** §7.4: the month a week at a time, up to the report's reference date. */
function weekByWeekSection(data: ReportData, done: readonly DoneThing[]): ReportSection {
  const from = data.range.from;
  const to = data.asOf;
  const lines: ReportLine[] = [];
  for (let monday = weekStart(from); monday <= to; monday = addDays(monday, 7)) {
    const sunday = addDays(monday, 6);
    const first = monday < from ? from : monday;
    const last = sunday > to ? to : sunday;
    const week = done.filter((thing) => thing.date >= first && thing.date <= last);
    const merged = new Set(week.flatMap((thing) => thing.prs.filter((pr) => pr.state === 'merged').map((pr) => pr.id))).size;
    lines.push(
      line(first === last ? formatDate(first) : rangeLabel(first, last), {
        people: [...new Set(week.flatMap((thing) => thing.people))].sort(),
        cells: [
          { label: 'Done', text: String(week.length) },
          { label: 'PRs merged', text: String(merged) },
        ],
      }),
    );
  }
  return section('Week by week', done.length === 0 ? [] : [
    {
      title: null,
      lines,
      columns: [
        { label: 'Week', from: 'text' },
        { label: 'Done', from: { cell: 'Done' } },
        { label: 'PRs merged', from: { cell: 'PRs merged' } },
        { label: 'People', from: 'people' },
      ],
    },
  ]);
}

/* ------------------------------------------------------------------ model */

const typeLabels = { daily: 'Daily report', weekly: 'Weekly report', monthly: 'Monthly report' } as const;

/** R-11: the same sections for every report; the month adds a week-by-week line. */
function sectionsFor(data: ReportData): readonly ReportSection[] {
  const done = finishedThings(data);
  const open = openWork(data);
  return [
    summarySection(data, done, open),
    doneSection(data, done),
    ...(data.kind === 'monthly' ? [weekByWeekSection(data, done)] : []),
    ...openSections(data, open),
    releasesSection(data),
    perPersonSection(done, open),
  ];
}

/** The header band's title: "Week 46 report", "November 2026 report", "Daily report". */
function reportTitle(data: ReportData): string {
  switch (data.kind) {
    case 'daily':
      return 'Daily report';
    case 'weekly':
      return `Week ${String(isoWeek(data.start))} report`;
    case 'monthly':
      return `${reportPeriodLabel('monthly', data.start)} report`;
    default:
      return data.kind satisfies never;
  }
}

/** Pure: applies R-01…R-13 and product spec §7. */
export function buildReportModel(data: ReportData, today: IsoDate): ReportModel {
  const note = data.note.trim();
  return {
    kind: data.kind,
    projectName: data.project.name,
    projectSlug: data.project.slug,
    typeLabel: typeLabels[data.kind],
    title: reportTitle(data),
    periodLabel: reportPeriodLabel(data.kind, data.start),
    periodStart: data.start,
    author: data.author,
    generatedLabel: formatDate(today),
    note: note === '' ? null : note,
    sections: sectionsFor(data).filter(hasContent),
  };
}
