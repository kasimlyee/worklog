import type { Pickers, PullRequestVM, StatusVM } from '#src/ui/view-models/common.ts';
import type { DashboardVM } from '#src/ui/view-models/dashboard.ts';
import type { EntryFormValues, EntryVM, LogVM } from '#src/ui/view-models/entries.ts';
import type { IssueDetailVM, IssueHistoryVM, IssueVM, TimelineEventVM } from '#src/ui/view-models/issues.ts';
import type { NoteFormValues, NoteVM } from '#src/ui/view-models/notes.ts';
import type { PlanItemDetailVM, PlanItemVM, PlansVM } from '#src/ui/view-models/plans.ts';
import type { ReleaseDetailVM, ReleaseVM } from '#src/ui/view-models/releases.ts';
import type { ReportModelVM, ReportsVM } from '#src/ui/view-models/reports.ts';
import type { PersonVM, PullRequestRowVM, SettingsVM } from '#src/ui/view-models/settings.ts';
import type { ProjectHeaderVM, ProjectSummaryVM } from '#src/ui/view-models/shell.ts';
import type { OverviewVM, WorkloadVM } from '#src/ui/view-models/overview.ts';

/* Realistic view-models for every screen state: empty, normal, long text, many items, every status. */

export const projectId = '11111111-1111-4111-8111-111111111111';
export const today = '2026-11-10';

const status = (tone: StatusVM['tone'], label: string): StatusVM => ({ tone, label });

export const statuses = {
  merged: status('success', 'Merged'),
  open: status('neutral', 'Open'),
  closed: status('danger', 'Closed'),
  planned: status('neutral', 'Planned'),
  inProgress: status('warning', 'In progress'),
  done: status('success', 'Done'),
  blocked: status('danger', 'Blocked'),
  overdue: status('danger', '3 days overdue'),
  dueSoon: status('warning', 'Due tomorrow'),
  onTrack: status('neutral', 'Due in 6 days'),
  onTime: status('success', 'Resolved on time'),
  late: status('danger', 'Resolved 2 days late'),
  released: status('success', 'Released'),
} as const;

export const longText =
  'Reworked the invoice export so that very long customer names, multi-line addresses and unusual characters like Łódź, Zoë and 中文 wrap correctly instead of overflowing the table and pushing the totals column off the printed page';

export const pickers: Pickers = {
  areas: [
    { value: 'a1', label: 'Frontend' },
    { value: 'a2', label: 'Backend' },
    { value: 'a3', label: 'Mobile' },
  ],
  people: [
    { value: 'p1', label: 'Ali' },
    { value: 'p2', label: 'Grace' },
    { value: 'p3', label: 'Wanjiru' },
  ],
  planItems: [{ value: 'i1', label: 'Ship login (due Thu 12 Nov)' }],
  issues: [
    {
      value: 's1',
      label: 'Crash on save',
      description: 'Saving a listing with more than 10 photos crashes the app on Android 13.',
      priority: { tone: 'danger', label: 'Urgent' },
      deadlineLabel: 'Deadline Fri 6 Nov',
    },
    { value: 's2', label: 'Slow dashboard query', description: '', priority: { tone: 'neutral', label: 'Medium' }, deadlineLabel: 'Deadline Mon 16 Nov' },
  ],
  pullRequests: [{ value: 'pr12', label: 'app #12 Add login' }],
  releases: [{ value: 'r1', label: '1.4.0' }],
};

export const emptyPickers: Pickers = { areas: [], people: [], planItems: [], issues: [], pullRequests: [], releases: [] };

export const pullRequest: PullRequestVM = {
  id: 'pr12',
  number: 12,
  repo: 'app',
  title: 'Add login',
  url: 'https://github.com/acme/app/pull/12',
  state: statuses.merged,
};

export const loginEntry: EntryVM = {
  id: 'e1',
  date: '2026-11-10',
  dateLabel: 'Tue 10 Nov',
  isWeekend: false,
  description: 'Wired the login form to the session API',
  area: 'Frontend',
  people: ['Ali', 'Grace'],
  pullRequests: [pullRequest, { ...pullRequest, id: 'pr40', number: 40, repo: 'api', title: 'Session endpoint', url: 'https://github.com/acme/api/pull/40' }],
  planItems: [{ id: 'i1', title: 'Ship login', completes: true }],
  issues: [],
};
export const weekendEntry: EntryVM = {
  id: 'e2',
  date: '2026-11-08',
  dateLabel: 'Sun 8 Nov',
  isWeekend: true,
  description: 'Hotfix for the payment webhook',
  area: null,
  people: ['Wanjiru'],
  pullRequests: [],
  planItems: [],
  issues: [
    {
      id: 's1',
      title: 'Crash on save',
      summary: 'Saving with many photos crashed on Android 13',
      cause: 'Images were decoded at full size',
      fix: 'Decode thumbnails, upload originals in the background',
      resolves: true,
    },
    { id: 's2', title: 'Slow dashboard query', summary: '', cause: '', fix: '', resolves: false },
  ],
};
const longEntry: EntryVM = {
  id: 'e3',
  date: '2026-11-06',
  dateLabel: 'Fri 6 Nov',
  isWeekend: false,
  description: longText,
  area: 'Backend',
  people: ['Grace'],
  pullRequests: [{ ...pullRequest, id: 'pr13', number: 13, title: 'Experiment: new cache', state: statuses.closed }],
  planItems: [],
  issues: [],
};

export const entries: readonly EntryVM[] = [loginEntry, weekendEntry, longEntry];

const shipLogin: PlanItemVM = {
  id: 'i1',
  title: 'Ship login',
  description: 'Email and password sign-in, with a session that survives a restart.',
  status: 'in_progress',
  statusTag: statuses.inProgress,
  dueDate: '2026-11-12',
  dueLabel: 'Due Thu 12 Nov',
  deadline: statuses.onTrack,
  area: 'Frontend',
  assignees: ['Ali', 'Grace'],
  issue: null,
  issueId: null,
  moves: [],
};
const billing: PlanItemVM = {
  id: 'i2',
  title: 'Migrate billing tables',
  description: '',
  status: 'blocked',
  statusTag: statuses.blocked,
  dueDate: '2026-11-06',
  dueLabel: 'Due Fri 6 Nov',
  deadline: statuses.overdue,
  area: 'Backend',
  assignees: ['Wanjiru'],
  issue: 'Crash on save',
  issueId: 's1',
  moves: [{ fromLabel: 'Wed 4 Nov', toLabel: 'Fri 6 Nov', whenLabel: '4 Nov 2026' }],
};
const releaseNotes: PlanItemVM = {
  id: 'i3',
  title: 'Write release notes',
  description: '',
  status: 'done',
  statusTag: statuses.done,
  dueDate: '2026-11-10',
  dueLabel: 'Due Tue 10 Nov',
  deadline: null,
  area: null,
  assignees: [],
  issue: null,
  issueId: null,
  moves: [],
};
const onboarding: PlanItemVM = {
  id: 'i4',
  title: 'Review the onboarding copy',
  description: '',
  status: 'planned',
  statusTag: statuses.planned,
  dueDate: '2026-11-11',
  dueLabel: 'Due Wed 11 Nov',
  deadline: statuses.dueSoon,
  area: 'Mobile',
  assignees: ['Ali'],
  issue: null,
  issueId: null,
  moves: [],
};

export const planItems: readonly PlanItemVM[] = [shipLogin, billing, releaseNotes, onboarding];

const crash: IssueVM = {
  id: 's1',
  title: 'Crash on save',
  description: 'Saving a listing with more than 10 photos crashes the app on Android 13.\nSeen by two brokers today.',
  externalUrl: 'https://jira.example.com/browse/APP-12',
  area: 'Mobile',
  assignees: ['Grace'],
  status: 'open',
  statusTag: statuses.open,
  priority: 'urgent',
  priorityTag: status('danger', 'Urgent'),
  assignedLabel: '2 Nov 2026',
  deadlineLabel: '6 Nov 2026',
  deadline: statuses.overdue,
  resolvedOnLabel: null,
  resolvedBy: null,
};
const slowQuery: IssueVM = {
  id: 's2',
  title: 'Slow dashboard query',
  description: '',
  externalUrl: null,
  area: null,
  assignees: ['Ali', 'Wanjiru'],
  status: 'in_progress',
  statusTag: statuses.inProgress,
  priority: 'high',
  priorityTag: status('warning', 'High'),
  assignedLabel: '9 Nov 2026',
  deadlineLabel: '11 Nov 2026',
  deadline: statuses.dueSoon,
  resolvedOnLabel: null,
  resolvedBy: null,
};
const typo: IssueVM = {
  id: 's3',
  title: 'Typo on invoice',
  description: '',
  externalUrl: null,
  area: 'Frontend',
  assignees: ['Grace'],
  status: 'resolved',
  statusTag: status('success', 'Resolved'),
  priority: 'low',
  priorityTag: status('neutral', 'Low'),
  assignedLabel: '1 Nov 2026',
  deadlineLabel: '3 Nov 2026',
  deadline: statuses.late,
  resolvedOnLabel: '5 Nov 2026',
  resolvedBy: pullRequest,
};

export const issues: readonly IssueVM[] = [crash, slowQuery, typo];

export const projects: readonly ProjectSummaryVM[] = [
  { id: projectId, name: 'Atlas', description: 'Field service app', overdueCount: 3 },
  { id: '22222222-2222-4222-8222-222222222222', name: 'Borealis', description: '', overdueCount: 0 },
];

const borealisId = '22222222-2222-4222-8222-222222222222';

export const overview: OverviewVM = {
  todayLabel: 'Tuesday 10 Nov 2026',
  projects: [
    { id: projectId, name: 'Atlas', description: 'Field service app', overdueCount: 3, today: { done: 1, total: 3 } },
    { id: borealisId, name: 'Borealis', description: '', overdueCount: 0, today: { done: 0, total: 0 } },
  ],
  attention: [
    {
      key: 'issue-s1', kind: 'issue', id: 's1', title: 'Crash on save', projectId, projectName: 'Atlas',
      dueLabel: 'Deadline Fri 6 Nov', deadline: statuses.overdue, priority: status('danger', 'Urgent'), people: ['Grace'],
    },
    {
      key: 'plan_item-i2', kind: 'plan_item', id: 'i2', title: 'Migrate billing tables', projectId, projectName: 'Atlas',
      dueLabel: 'Due Fri 6 Nov', deadline: statuses.overdue, priority: null, people: ['Wanjiru'],
    },
  ],
  dueSoon: [
    {
      key: 'issue-b1', kind: 'issue', id: 'b1', title: 'Payment retries', projectId: borealisId, projectName: 'Borealis',
      dueLabel: 'Deadline Wed 11 Nov', deadline: statuses.dueSoon, priority: null, people: ['Ali'],
    },
  ],
  recentlyDone: [
    { key: 'plan_item-i3', kind: 'plan_item', id: 'i3', title: 'Write release notes', projectId, projectName: 'Atlas', doneLabel: 'Tue 10 Nov' },
    { key: 'issue-s3', kind: 'issue', id: 's3', title: 'Typo on invoice', projectId, projectName: 'Atlas', doneLabel: 'Thu 5 Nov' },
  ],
};

export const emptyOverview: OverviewVM = { todayLabel: 'Saturday 14 Nov 2026', projects: [], attention: [], dueSoon: [], recentlyDone: [] };

export const workload: readonly WorkloadVM[] = [
  { id: 'p1', name: 'Ali', openItems: 2, overdueItems: 0, blockedItems: 0, openIssues: 1, overdueIssues: 0, doneRecently: 4, projects: ['Atlas', 'Borealis'] },
  { id: 'p2', name: 'Grace', openItems: 3, overdueItems: 1, blockedItems: 1, openIssues: 2, overdueIssues: 1, doneRecently: 6, projects: ['Atlas'] },
];

export const projectHeader: ProjectHeaderVM = { id: projectId, name: 'Atlas', isArchived: false, overdueCount: 3 };

export const dashboard: DashboardVM = {
  todayLabel: 'Tuesday 10 Nov 2026',
  pulse: { overdue: 2, dueSoon: 1, today: { done: 1, total: 2 }, loggedThisWeek: 7 },
  urgent: [
    { id: 's1', kind: 'issue', title: 'Crash on save', dueLabel: 'Deadline 6 Nov', deadline: statuses.overdue, priority: status('danger', 'Urgent'), people: ['Grace'] },
    { id: 'i2', kind: 'plan_item', title: 'Migrate billing tables', dueLabel: 'Due Fri 6 Nov', deadline: statuses.overdue, priority: null, people: ['Wanjiru'] },
  ],
  dueSoon: [{ id: 'i4', kind: 'plan_item', title: 'Review the onboarding copy', dueLabel: 'Due Wed 11 Nov', deadline: statuses.dueSoon, priority: null, people: ['Ali'] }],
  todaysPlan: [releaseNotes, shipLogin],
  openIssues: [crash, slowQuery],
  recentEntries: entries,
};

export const emptyDashboard: DashboardVM = {
  todayLabel: 'Saturday 14 Nov 2026',
  pulse: { overdue: 0, dueSoon: 0, today: null, loggedThisWeek: 0 },
  urgent: [], dueSoon: [], todaysPlan: null, openIssues: [], recentEntries: [] };

export const plans: PlansVM = {
  horizon: 'week',
  label: 'Week of 9–13 Nov 2026',
  periodStart: '2026-11-09',
  periodEnd: '2026-11-13',
  previousQuery: 'horizon=week&date=2026-11-02',
  nextQuery: 'horizon=week&date=2026-11-16',
  currentQuery: 'horizon=week&date=2026-11-10',
  canAdd: true,
  defaultDueDate: '2026-11-13',
  items: planItems,
  exports: [
    { kind: 'weekly', start: '2026-11-09', label: 'Week of 9–13 Nov 2026' },
    { kind: 'monthly', start: '2026-11-01', label: 'November 2026' },
  ],
  alsoDue: [],
  days: [
    { date: '2026-11-09', label: 'Monday 9 Nov 2026', items: [billing] },
    { date: '2026-11-10', label: 'Tuesday 10 Nov 2026', items: [releaseNotes] },
    { date: '2026-11-11', label: 'Wednesday 11 Nov 2026', items: [onboarding] },
    { date: '2026-11-12', label: 'Thursday 12 Nov 2026', items: [shipLogin] },
    { date: '2026-11-13', label: 'Friday 13 Nov 2026', items: [] },
  ],
};

export const weekendDayPlan: PlansVM = {
  ...plans,
  horizon: 'day',
  label: 'Saturday 14 Nov 2026',
  periodStart: '2026-11-14',
  periodEnd: '2026-11-14',
  canAdd: false,
  items: [],
  days: null,
};

/** BR-49: a day with nothing of its own, but a week-plan item due that day. */
export const dayPlanWithWeekItems: PlansVM = {
  ...plans,
  horizon: 'day',
  label: 'Tuesday 10 Nov 2026',
  periodStart: '2026-11-10',
  periodEnd: '2026-11-10',
  items: [],
  days: null,
  alsoDue: [{ heading: 'Also due from the week plan', items: [releaseNotes] }],
};

export const planItemDetail: PlanItemDetailVM = {
  ...billing,
  description: 'Move invoices and payments to the new schema.',
  horizon: 'week',
  planLabel: 'Week of 2–6 Nov 2026',
  form: { title: 'Migrate billing tables', description: 'Move invoices and payments to the new schema.', areaId: 'a2', issueId: 's1', personIds: ['p3'] },
};

export const log: LogVM = {
  days: [
    { date: '2026-11-10', label: 'Tuesday 10 Nov 2026', isWeekend: false, entries: [loginEntry] },
    { date: '2026-11-08', label: 'Sunday 8 Nov 2026', isWeekend: true, entries: [weekendEntry] },
    { date: '2026-11-06', label: 'Friday 6 Nov 2026', isWeekend: false, entries: [longEntry] },
  ],
  filters: { areaId: '', personId: '', pullRequestId: '', issueId: '', planItemId: '', q: '' },
  isFiltered: false,
  nextPageQuery: 'cursor=abc',
  // The weekend hotfix, picked from the list: it carries Issue / Cause / Fix notes.
  selected: weekendEntry,
  isSelectionExplicit: true,
  listQuery: '',
};

export const emptyLog: LogVM = {
  days: [],
  filters: { areaId: 'a1', personId: '', pullRequestId: '', issueId: '', planItemId: '', q: 'nothing here' },
  isFiltered: true,
  nextPageQuery: null,
  selected: null,
  isSelectionExplicit: false,
  listQuery: 'areaId=a1&q=nothing+here',
};

export const entryValues: EntryFormValues = {
  workDate: '2026-11-10',
  description: 'Wired the login form to the session API',
  areaId: 'a1',
  personIds: ['p1', 'p2'],
  prUrls: 'https://github.com/acme/app/pull/12',
  planItems: [{ id: 'i1', title: 'Ship login', completes: false }],
  issues: [{ id: 's1', title: 'Crash on save', summary: 'Crash when saving', cause: '', fix: '', resolves: false }],
};

export const issueDetail: IssueDetailVM = {
  ...crash,
  form: { title: 'Crash on save', description: 'Saving a listing with more than 10 photos crashes the app on Android 13.\nSeen by two brokers today.', priority: 'urgent', externalUrl: 'https://jira.example.com/browse/APP-12', areaId: 'a3', personIds: ['p2'], assignedOn: '2026-11-02', deadline: '2026-11-06' },
};

export const resolvedIssueDetail: IssueDetailVM = { ...issueDetail, ...(issues[2] ?? issues[0]) };

const nextRelease: ReleaseVM = { id: 'r2', version: '1.5.0', status: statuses.planned, targetLabel: '20 Nov 2026', releasedLabel: null, notesHtml: '', pullRequests: [] };
const shipped: ReleaseVM = {
  id: 'r1',
  version: '1.4.0',
  status: statuses.released,
  targetLabel: '10 Nov 2026',
  releasedLabel: '12 Nov 2026',
  notesHtml: '<p><strong>Highlights</strong>: sign-in with GitHub.</p>\n',
  pullRequests: [pullRequest],
};

export const releases: readonly ReleaseVM[] = [nextRelease, shipped];

export const releaseDetail: ReleaseDetailVM = {
  ...shipped,
  form: { version: '1.4.0', status: 'released', targetDate: '2026-11-10', releasedOn: '2026-11-12', notes: '**Highlights**: sign-in with GitHub.', pullRequestIds: ['pr12'] },
  attachedNotes: [{ id: 'n1', title: 'Rollout checklist' }],
};

export const note: NoteVM = {
  id: 'n1',
  title: 'Rollout checklist',
  bodyHtml: '<h3>Steps</h3>\n<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>\n<ul>\n<li>Back up the database</li>\n</ul>\n',
  updatedLabel: '9 Nov 2026',
  release: { id: 'r1', version: '1.4.0' },
  pullRequest,
  links: [{ label: 'Runbook', url: 'https://docs.example.com/runbook' }],
};

export const notes: readonly NoteVM[] = [note];

export const noteValues: NoteFormValues = {
  title: 'Rollout checklist',
  body: '# Steps\n\n- Back up the database',
  releaseId: 'r1',
  pullRequestId: '',
  links: [{ label: 'Runbook', url: 'https://docs.example.com/runbook' }],
};

type ReportLineFixture = ReportModelVM['sections'][number]['groups'][number]['lines'][number];
type ReportColumnsFixture = ReportModelVM['sections'][number]['groups'][number]['columns'];

const reportLine = (
  text: string,
  detail: string | null = null,
  people: readonly string[] = [],
  tags: ReportLineFixture['tags'] = [],
  cells: ReportLineFixture['cells'] = [],
): ReportLineFixture => ({ text, tags, detail, people, children: [], cells });

const cellsOf = (values: Record<string, string>) => Object.entries(values).map(([label, text]) => ({ label, text }));
const doneTag = { tone: 'success', label: 'Done' } as const;

const doneColumns: ReportColumnsFixture = [
  { label: 'Work', from: 'text', withDetail: true },
  { label: 'Date', from: { cell: 'Date' } },
  { label: 'Pull requests', from: { cell: 'Pull requests' } },
  { label: 'Status', from: 'tags' },
  { label: 'People', from: 'people' },
];
const openColumns: ReportColumnsFixture = [
  { label: 'Work', from: 'text', withDetail: true },
  { label: 'Area', from: { cell: 'Area' } },
  { label: 'Due', from: { cell: 'Due' } },
  { label: 'Priority', from: { cell: 'Priority' } },
  { label: 'Status', from: 'tags' },
  { label: 'People', from: 'people' },
];
const personColumns: ReportColumnsFixture = [
  { label: 'Person', from: 'text' },
  { label: 'Done', from: { cell: 'Done' } },
  { label: 'In progress', from: { cell: 'In progress' } },
  { label: 'Blocked', from: { cell: 'Blocked' } },
  { label: 'Overdue', from: { cell: 'Overdue' } },
];

const doneSection = {
  title: 'Done',
  summary: [],
  groups: [
    {
      title: 'Frontend',
      columns: doneColumns,
      lines: [reportLine('Add login', 'Wired the login form to the session API', ['Ali', 'Grace'], [doneTag], cellsOf({ Date: 'Tue 10 Nov', 'Pull requests': 'app#12' }))],
    },
    {
      title: 'General',
      columns: doneColumns,
      lines: [
        reportLine('Crash on save', 'Saving retried the old request; now it waits for the first one', ['Wanjiru'], [{ tone: 'danger', label: 'Fixed 4 days late' }], cellsOf({ Date: 'Thu 12 Nov', 'Pull requests': 'app#14' })),
      ],
    },
  ],
};

const openSections = [
  {
    title: 'Blocked',
    summary: [],
    groups: [{ title: null, columns: openColumns, lines: [reportLine('Payment retries', null, ['Ali'], [{ tone: 'danger', label: 'Blocked' }], cellsOf({ Area: 'Backend', Due: 'Fri 13 Nov', Priority: 'High' }))] }],
  },
  {
    title: 'Overdue',
    summary: [],
    groups: [{ title: null, columns: openColumns, lines: [reportLine('Migrate billing tables', null, ['Wanjiru'], [{ tone: 'danger', label: '3 days overdue' }], cellsOf({ Area: 'Backend', Due: 'Tue 10 Nov', Priority: '' }))] }],
  },
];

const personSection = {
  title: 'Per person',
  summary: [],
  groups: [
    {
      title: null,
      columns: personColumns,
      lines: [
        reportLine('Ali', null, [], [], cellsOf({ Done: '1', 'In progress': '0', Blocked: '1', Overdue: '0' })),
        reportLine('Grace', null, [], [], cellsOf({ Done: '1', 'In progress': '0', Blocked: '0', Overdue: '0' })),
        reportLine('Wanjiru', null, [], [], cellsOf({ Done: '1', 'In progress': '0', Blocked: '0', Overdue: '1' })),
      ],
    },
  ],
};

export const reportModel: ReportModelVM = {
  projectName: 'Atlas',
  typeLabel: 'Weekly report',
  periodLabel: 'Week of 9–13 Nov 2026',
  author: 'Kasim',
  generatedLabel: '20 Nov 2026',
  note: 'Short week: public holiday on Friday.',
  sections: [
    {
      title: 'Summary',
      summary: [
        { label: 'Done', value: 2 },
        { label: 'In progress', value: 0 },
        { label: 'Blocked', value: 1 },
        { label: 'Overdue', value: 1 },
        { label: 'PRs merged', value: 2 },
      ],
      groups: [],
    },
    doneSection,
    ...openSections,
    personSection,
  ],
};

export const reports: ReportsVM = {
  kind: 'weekly',
  start: '2026-11-09',
  previousQuery: 'kind=weekly&date=2026-11-02',
  nextQuery: 'kind=weekly&date=2026-11-16',
  pdfHref: `/projects/${projectId}/reports/export?kind=weekly&start=2026-11-09&format=pdf`,
  markdownHref: `/projects/${projectId}/reports/export?kind=weekly&start=2026-11-09&format=md`,
  note: 'Short week: public holiday on Friday.',
  model: reportModel,
};

/** A month (product spec §7.4): the weekly sections plus week by week. */
export const monthlyReports: ReportsVM = {
  ...reports,
  kind: 'monthly',
  start: '2026-11-01',
  note: '',
  model: {
    ...reportModel,
    typeLabel: 'Monthly report',
    periodLabel: 'November 2026',
    note: null,
    sections: [
      {
        title: 'Summary',
        summary: [
          { label: 'Done', value: 2 },
          { label: 'In progress', value: 0 },
          { label: 'Blocked', value: 1 },
          { label: 'Overdue', value: 1 },
          { label: 'PRs merged', value: 2 },
          { label: 'Releases', value: 1 },
        ],
        groups: [],
      },
      doneSection,
      {
        title: 'Week by week',
        summary: [],
        groups: [
          {
            title: null,
            columns: [
              { label: 'Week', from: 'text' },
              { label: 'Done', from: { cell: 'Done' } },
              { label: 'PRs merged', from: { cell: 'PRs merged' } },
              { label: 'People', from: 'people' },
            ],
            lines: [
              reportLine('2–8 Nov', null, [], [], cellsOf({ Done: '0', 'PRs merged': '0' })),
              reportLine('9–15 Nov', null, ['Ali', 'Grace', 'Wanjiru'], [], cellsOf({ Done: '2', 'PRs merged': '2' })),
              reportLine('16–22 Nov', null, [], [], cellsOf({ Done: '0', 'PRs merged': '0' })),
            ],
          },
        ],
      },
      ...openSections,
      {
        title: 'Releases',
        summary: [],
        groups: [{ title: null, lines: [reportLine('1.4.0', '12 Nov 2026 · app#12', [], [{ tone: 'success', label: 'Released' }])] }],
      },
      personSection,
    ],
  },
};

export const emptyReports: ReportsVM = { ...reports, note: '', model: { ...reportModel, note: null, sections: [] } };

export const settings: SettingsVM = {
  project: { id: projectId, name: 'Atlas', description: 'Field service app', isArchived: false },
  areas: [
    { id: 'a1', name: 'Frontend', isArchived: false },
    { id: 'a2', name: 'Backend', isArchived: false },
    { id: 'a3', name: 'Mobile', isArchived: false },
    { id: 'a4', name: 'Legacy', isArchived: true },
  ],
  github: { owner: '', projectNumber: '', since: '', isLinked: false, lastRun: null, waiting: [] },
};

export const linkedSettings: SettingsVM = {
  ...settings,
  github: {
    owner: 'acme',
    projectNumber: '3',
    since: '2026-11-02',
    isLinked: true,
    lastRun: { when: '10 Nov, 09:30', outcome: 'ok', summary: '2 issues added, 1 log entries added, 1 waiting', error: '' },
    waiting: [{ url: 'https://github.com/acme/app/issues/7', title: 'Offline mode', missing: 'an assignee and a Target date or Week', repository: 'acme/app' }],
  },
};

export const people: readonly PersonVM[] = [
  { id: 'p1', name: 'Ali', githubLogin: 'ali-dev', isArchived: false },
  { id: 'p2', name: 'Grace', githubLogin: '', isArchived: false },
  { id: 'p9', name: 'Former Dev', githubLogin: '', isArchived: true },
];

export const pullRequestRows: readonly PullRequestRowVM[] = [
  { ...pullRequest, owner: 'acme' },
  { ...pullRequest, id: 'pr14', number: 14, title: 'Error states', state: statuses.open, owner: 'acme' },
];

export const manyEntries: readonly EntryVM[] = Array.from({ length: 60 }, (_, index) => ({
  ...loginEntry,
  id: `many-${String(index)}`,
  description: `Entry ${String(index + 1)}`,
}));

const event = (fields: Partial<TimelineEventVM> & Pick<TimelineEventVM, 'key' | 'date' | 'dateLabel' | 'kind' | 'title'>): TimelineEventVM => ({
  detail: null,
  people: [],
  tags: [],
  planItemId: null,
  entryId: null,
  pullRequests: [],
  notes: [],
  ...fields,
});

const assignedEvent = event({ key: 'assigned', date: '2026-11-02', dateLabel: '2 Nov 2026', kind: 'assigned', title: 'Assigned', detail: 'Deadline 6 Nov 2026', people: ['Grace'] });

export const openIssueHistory: IssueHistoryVM = {
  isResolved: false,
  summary: [],
  events: [
    assignedEvent,
    event({ key: 'plan-i9', date: '2026-11-10', dateLabel: '10 Nov 2026', kind: 'planned', title: 'Crash on save', detail: 'Planned for Tue 10 Nov', people: ['Grace'], tags: [statuses.inProgress], planItemId: 'i9' }),
  ],
};

export const resolvedIssueHistory: IssueHistoryVM = {
  isResolved: true,
  summary: [
    { label: 'Resolved', value: '5 Nov 2026' },
    { label: 'Against the deadline', value: '2 days late' },
    { label: 'Took', value: '4 days' },
    { label: 'Log entries', value: '2' },
    { label: 'Worked on by', value: 'Ali, Grace' },
    { label: 'Pull requests', value: 'app #12' },
    { label: 'Cause', value: 'Share links pointed at the old API server' },
    { label: 'Fix', value: 'Moved the short-link domain to the new VM' },
  ],
  events: [
    assignedEvent,
    event({ key: 'entry-e7', date: '2026-11-03', dateLabel: '3 Nov 2026', kind: 'logged', title: 'Found the cause: the old API server', people: ['Ali'], entryId: 'e7' }),
    event({ key: 'plan-i9', date: '2026-11-05', dateLabel: '5 Nov 2026', kind: 'planned', title: 'Fix share links', detail: 'Planned for Wed 4 Nov, done Thu 5 Nov · moved 1×', people: ['Grace'], tags: [statuses.done], planItemId: 'i9' }),
    event({ key: 'entry-e8', date: '2026-11-05', dateLabel: '5 Nov 2026', kind: 'logged', title: 'Moved go.nestlyhousing.org to the new VM', detail: 'Backend', people: ['Grace'], entryId: 'e8', pullRequests: [pullRequest], tags: [{ tone: 'success', label: 'Fixed it' }], notes: [{ label: 'Cause', text: 'Share links pointed at the old API server' }, { label: 'Fix', text: 'Moved the short-link domain to the new VM' }] }),
    event({ key: 'resolved', date: '2026-11-05', dateLabel: '5 Nov 2026', kind: 'resolved', title: 'Resolved', tags: [statuses.late], pullRequests: [pullRequest] }),
  ],
};
