import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EntryVM } from '#src/ui/view-models/entries.ts';
import * as f from '#src/ui/fixtures/fixtures.ts';
import type { FormAction, PlainAction } from '#src/ui/view-models/forms.ts';
import { DashboardScreen } from './dashboard-screen.tsx';
import { EntryEditScreen, LogScreen } from './log-screen.tsx';
import { IssueScreen, IssuesScreen } from './issue-screens.tsx';
import { NewReleaseScreen, ReleaseScreen, ReleasesScreen } from './release-screens.tsx';
import { NoteEditScreen, NoteScreen, NotesScreen } from './note-screens.tsx';
import { PlanItemScreen } from './plan-item-screen.tsx';
import { PlansScreen } from './plans-screen.tsx';
import { ProjectsScreen } from './projects-screen.tsx';
import { ReportsScreen } from './reports-screen.tsx';
import { MembersScreen, PeopleScreen, PullRequestsScreen, SettingsScreen } from './settings-screens.tsx';
import { SignInScreen } from './sign-in-screen.tsx';
import { ProjectHeader } from './project-header.tsx';
import { AppShell } from './app-shell.tsx';
import { ProjectNav } from './project-nav.tsx';

vi.mock('next/navigation', () => ({ usePathname: () => `/projects/${f.projectId}/issues/s1`, useSearchParams: () => new URLSearchParams() }));

const formAction: FormAction = () => Promise.resolve({ status: 'idle' });
const plainAction: PlainAction = () => Promise.resolve();

/** Every screen has exactly one h1, and no heading level is skipped. */
function expectHeadingOrder(): void {
  const levels = screen.getAllByRole('heading').map((heading) => Number(heading.tagName.slice(1)));
  expect(levels.filter((level) => level === 1)).toHaveLength(1);
  levels.forEach((level, index) => {
    expect(level - (levels[index - 1] ?? 0), `heading ${String(index)} jumps from h${String(levels[index - 1])} to h${String(level)}`).toBeLessThanOrEqual(1);
  });
}

function tagsIn(container: HTMLElement): readonly string[] {
  return [...container.querySelectorAll('[data-tone]')].map((tag) => `${tag.getAttribute('data-tone') ?? ''}:${tag.textContent}`);
}

describe('shell', () => {
  it('sign in has one GitHub button and shows a notice', () => {
    render(<SignInScreen notice="expired" />);

    expect(screen.getByRole('link', { name: 'Sign in with GitHub' }).getAttribute('href')).toBe('/auth/github');
    expect(screen.getByRole('status').textContent).toBe('Your session has ended. Please sign in again.');
    expectHeadingOrder();
  });

  it('the app shell has a skip link, main landmark and a sign-out button', () => {
    render(
      <AppShell signOut={plainAction}>
        <h1>Page</h1>
      </AppShell>,
    );

    expect(screen.getByRole('link', { name: 'Skip to content' }).getAttribute('href')).toBe('#main');
    expect(screen.getByRole('main').id).toBe('main');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDefined();
  });

  it('the project nav marks the current section, including sub-pages', () => {
    render(<ProjectNav projectId={f.projectId} />);

    expect(screen.getByRole('link', { name: 'Issues' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBeNull();
  });

  it('BR-13: the project header shows the red overdue count and an archived note', () => {
    render(<ProjectHeader project={{ ...f.projectHeader, isArchived: true }} />);

    expect(tagsIn(document.body)).toEqual(['danger:3 overdue']);
    expect(screen.getByRole('note').textContent).toContain('archived');
  });
});

describe('overview (project switcher)', () => {
  it('BR-13: shows each project with its red overdue count and today’s progress', () => {
    render(<ProjectsScreen overview={f.overview} createProject={formAction} />);

    const cards = screen.getByRole('list', { name: 'Projects' });
    expect(within(cards).getByRole('link', { name: 'Atlas' })).toBeDefined();
    expect(tagsIn(cards)).toEqual(['danger:3 overdue', 'neutral:Nothing overdue']);
    expect(within(cards).getByText('Today: 1 of 3 done')).toBeDefined();
    expectHeadingOrder();
  });

  it('BR-42: lists what needs attention across projects, each naming and linking its project', () => {
    render(<ProjectsScreen overview={f.overview} createProject={formAction} />);

    const attention = screen.getByRole('region', { name: 'Needs attention' });
    expect(within(attention).getByRole('link', { name: 'Crash on save' }).getAttribute('href')).toBe(`/projects/${f.projectId}/issues/s1`);
    expect(within(attention).getAllByRole('link', { name: 'Atlas' })).toHaveLength(2);
    expect(tagsIn(attention)).toEqual(['danger:Urgent', 'danger:3 days overdue', 'danger:3 days overdue']);
    expect(within(screen.getByRole('region', { name: 'Due soon' })).getByRole('link', { name: 'Borealis' })).toBeDefined();
    expect(within(screen.getByRole('region', { name: 'Done in the last 7 days' })).getAllByRole('listitem')).toHaveLength(2);
    const tiles = document.querySelector('dl[aria-label="Across all projects"]');
    expect(tiles?.textContent).toContain('Projects needing attention1 of 2');
  });

  it('shows the empty states with no projects', () => {
    render(<ProjectsScreen overview={f.emptyOverview} createProject={formAction} />);

    expect(screen.getByText('No projects yet. Create the first one below.')).toBeDefined();
    expect(screen.getByText('Nothing overdue in any project.')).toBeDefined();
    expect(screen.getByText('Nothing finished in the last 7 days.')).toBeDefined();
  });
});

describe('workload (BR-43)', () => {
  it('BR-43: shows each person’s open, overdue and blocked assignments, with overdue in red', () => {
    render(<PeopleScreen people={f.people} workload={f.workload} create={formAction} rename={formAction} setArchived={plainAction} />);

    const table = screen.getByRole('table', { name: 'Assignments per person across all active projects' });
    const grace = within(table).getByRole('row', { name: /Grace/ });
    expect(within(grace).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['3', '2', '2', '1', '6', 'Atlas']);
    expect(tagsIn(grace)).toEqual(['danger:2', 'warning:1']);
    expect(screen.getByText(/not a measure of anyone’s productivity/)).toBeDefined();
  });
});

describe('dashboard', () => {
  it('recent entries are one line each — the first thing done, how many more, what it closed — and open in the log', () => {
    const batch: EntryVM = {
      ...f.loginEntry,
      id: 'e9',
      description: '1. Similar houses by the same broker: a tab. 2. Regions on sales comments: a filter. 3. Commission column: removed.',
    };
    render(<DashboardScreen projectId={f.projectId} vm={{ ...f.dashboard, recentEntries: [batch, f.weekendEntry] }} setStatus={plainAction} planToday={plainAction} />);

    const recent = screen.getByRole('region', { name: 'Recent entries' });
    const [row, notes] = within(recent).getAllByRole('link').filter((link) => link.getAttribute('href')?.includes('entry=') === true);
    expect(row?.getAttribute('href')).toBe(`/projects/${f.projectId}/log?entry=e9`);
    expect(row?.textContent).toContain('Similar houses by the same broker');
    expect(row?.textContent).toContain('+2 more');
    expect(row?.textContent).toContain('Finished 1 plan item');
    expect(row?.textContent).not.toContain('Regions on sales comments');
    // Notes-only entries read by their first note; the cause and fix wait in the log.
    expect(notes?.textContent).toContain('Fixed 1 issue');
    expect(within(recent).queryByText('Images were decoded at full size')).toBeNull();
  });

  it('BR-13: urgent lists overdue items in red, with their labels', () => {
    render(<DashboardScreen projectId={f.projectId} vm={f.dashboard} setStatus={plainAction} planToday={plainAction} />);

    const urgent = screen.getByRole('region', { name: 'Urgent' });
    expect(within(urgent).getAllByRole('link').map((link) => link.textContent)).toEqual(['Crash on save', 'Migrate billing tables']);
    expect(tagsIn(urgent)).toEqual(['danger:Urgent', 'danger:3 days overdue', 'danger:3 days overdue']);
    expectHeadingOrder();
  });

  it('BR-14: due soon is yellow', () => {
    render(<DashboardScreen projectId={f.projectId} vm={f.dashboard} setStatus={plainAction} planToday={plainAction} />);

    expect(tagsIn(screen.getByRole('region', { name: 'Due soon' }))).toEqual(['warning:Due tomorrow']);
  });

  it('shows every section’s empty state, and the weekend message instead of today’s plan', () => {
    render(<DashboardScreen projectId={f.projectId} vm={f.emptyDashboard} setStatus={plainAction} planToday={plainAction} />);

    for (const message of ['Nothing overdue.', 'Nothing due today or on the next working day.', 'It is the weekend: there is no day plan today.', 'No issues.', 'No work logged yet.']) {
      expect(screen.getByText(message)).toBeDefined();
    }
  });
});

describe('plans', () => {
  it('BR-10: lists items with status, deadline state and assignees; status is changeable', () => {
    render(<PlansScreen projectId={f.projectId} vm={f.plans} pickers={f.pickers} createItem={formAction} setStatus={plainAction} />);

    expect(screen.getByRole('heading', { name: 'Week of 9–13 Nov 2026' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Week' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByLabelText<HTMLSelectElement>('Status of Ship login').value).toBe('in_progress');
    // BR-45: "Done" is not a choice — a log finishes an item.
    expect([...screen.getByLabelText<HTMLSelectElement>('Status of Ship login').options].map((o) => o.value)).toEqual(['planned', 'in_progress', 'blocked']);
    expect(tagsIn(document.body)).toContain('danger:Blocked');
    expect(tagsIn(document.body)).toContain('danger:3 days overdue');
    expect(screen.getByText('Moved 1×')).toBeDefined();
    expectHeadingOrder();
  });

  it('BR-48: the add form has a description field, and items show theirs under the title', () => {
    render(<PlansScreen projectId={f.projectId} vm={f.plans} pickers={f.pickers} createItem={formAction} setStatus={plainAction} />);

    const add = screen.getByRole('form', { name: 'Add plan item' });
    expect(within(add).getByLabelText<HTMLTextAreaElement>('Description').maxLength).toBe(2000);
    expect(screen.getByText('Email and password sign-in, with a session that survives a restart.')).toBeDefined();
  });

  it('BR-49: a day plan lists the week plan items due that day under their own heading', () => {
    render(<PlansScreen projectId={f.projectId} vm={f.dayPlanWithWeekItems} pickers={f.pickers} createItem={formAction} setStatus={plainAction} />);

    expect(screen.getByRole('heading', { name: 'Also due from the week plan' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Write release notes' })).toBeDefined();
    expect(screen.getByText('Nothing on this plan itself.')).toBeDefined();
  });

  it('BR-47: offers the week and the month plan as PDF or Markdown downloads', () => {
    render(<PlansScreen projectId={f.projectId} vm={f.plans} pickers={f.pickers} createItem={formAction} setStatus={plainAction} />);

    expect(screen.getByText('Export plan')).toBeDefined();
    // Inside a closed <details> (jsdom does not open it); the E2E test clicks through.
    expect(screen.getByRole('link', { name: 'PDF of the week plan', hidden: true }).getAttribute('href')).toBe(`/projects/${f.projectId}/plans/export?kind=weekly&start=2026-11-09&format=pdf`);
    expect(screen.getByRole('link', { name: 'Markdown of the month plan', hidden: true }).getAttribute('href')).toBe(`/projects/${f.projectId}/plans/export?kind=monthly&start=2026-11-01&format=md`);
  });

  it('BR-11: the due date input is limited to the plan period', () => {
    render(<PlansScreen projectId={f.projectId} vm={f.plans} pickers={f.pickers} createItem={formAction} setStatus={plainAction} />);

    const due = screen.getByLabelText('Due date');
    expect([due.getAttribute('min'), due.getAttribute('max')]).toEqual(['2026-11-09', '2026-11-13']);
  });

  it('BR-03: a weekend day plan cannot take items', () => {
    render(<PlansScreen projectId={f.projectId} vm={f.weekendDayPlan} pickers={f.pickers} createItem={formAction} setStatus={plainAction} />);

    expect(screen.getByText('Day plans cover working days only. Pick a weekday to plan.')).toBeDefined();
    expect(screen.getByText('Nothing planned for this period yet.')).toBeDefined();
  });

  it('BR-15: a plan item shows its move form and its history', () => {
    render(
      <PlanItemScreen projectId={f.projectId} item={f.planItemDetail} pickers={f.pickers} update={formAction} move={formAction} setStatus={plainAction} remove={plainAction} />,
    );

    expect(screen.getByLabelText('New due date')).toBeDefined();
    expect(screen.getByText(/Moved from Wed 4 Nov to Fri 6 Nov/)).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>('Wanjiru').checked).toBe(true);
    expectHeadingOrder();
  });

  it('BR-48: a plan item shows its description, and the edit form is prefilled with it', () => {
    render(
      <PlanItemScreen projectId={f.projectId} item={f.planItemDetail} pickers={f.pickers} update={formAction} move={formAction} setStatus={plainAction} remove={plainAction} />,
    );

    expect(within(screen.getByRole('region', { name: 'Description' })).getByText('Move invoices and payments to the new schema.')).toBeDefined();
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Description' }).value).toBe('Move invoices and payments to the new schema.');
  });

  it('BR-15: a done item cannot be moved until reopened', () => {
    const done = { ...f.planItemDetail, status: 'done' as const, deadline: null, moves: [] };
    render(<PlanItemScreen projectId={f.projectId} item={done} pickers={f.pickers} update={formAction} move={formAction} setStatus={plainAction} remove={plainAction} />);

    expect(screen.queryByLabelText('New due date')).toBeNull();
    expect(screen.getByText('Never moved.')).toBeDefined();
  });
});

describe('log', () => {
  it('BR-18: lists entries by day, newest first, labelling weekend work', () => {
    render(<LogScreen projectId={f.projectId} vm={f.log} pickers={f.pickers} />);

    const list = screen.getByRole('navigation', { name: 'Entries by day' });
    expect(within(list).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Tuesday 10 Nov 2026',
      'Sunday 8 Nov 2026Weekend',
      'Friday 6 Nov 2026',
    ]);
    expect(within(list).getByRole('link', { name: 'Older entries' })).toBeDefined();
    expectHeadingOrder();
  });

  it('option B: each entry in the list links to itself, keeping filters; the picked one is marked and shown in full', () => {
    render(<LogScreen projectId={f.projectId} vm={{ ...f.log, listQuery: 'areaId=a1' }} pickers={f.pickers} />);

    const list = screen.getByRole('navigation', { name: 'Entries by day' });
    const picked = within(list).getByRole('link', { current: true });
    expect(picked.getAttribute('href')).toBe(`/projects/${f.projectId}/log?areaId=a1&entry=e2`);
    expect(picked.textContent).toContain('Hotfix for the payment webhook');
    expect(picked.textContent).toContain('1 change');
    const detail = screen.getByRole('article');
    expect(within(detail).getByRole('heading', { level: 2 }).textContent).toBe('Hotfix for the payment webhook');
    expect(within(detail).getByRole('link', { name: 'Edit entry: Hotfix for the payment webhook' }).getAttribute('href')).toBe(`/projects/${f.projectId}/log/e2/edit`);
  });

  it('BR-44: the picked entry shows What / Why / Change — words that fit fixes and new features alike', () => {
    render(<LogScreen projectId={f.projectId} vm={f.log} pickers={f.pickers} />);

    const table = screen.getByRole('table', { name: 'What changed and why' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['What', 'Why', 'Change']);
    expect(within(table).getByText('Images were decoded at full size')).toBeDefined();
    expect(within(table).getByText('Decode thumbnails, upload originals in the background')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Crash on save' }).getAttribute('href')).toBe(`/projects/${f.projectId}/issues/s1`);
    expect(tagsIn(screen.getByRole('article'))).toContain('success:Fixed');
  });

  it('a pasted summary of plan work is titled by its changes and laid out one change per row', () => {
    const batch: EntryVM = {
      ...f.loginEntry,
      description: '1. Similar houses by the same broker: a tab shows them. 2. Regions on sales comments: comments have a region. 3. Commission column: removed.',
      planItems: [{ id: 'i1', title: 'Drafts (admin) — List listings still in draft', completes: true }],
    };
    render(<LogScreen projectId={f.projectId} vm={{ ...f.log, selected: batch }} pickers={f.pickers} />);

    const detail = screen.getByRole('article');
    expect(within(detail).getByRole('heading', { level: 2 }).textContent).toBe('Similar houses by the same broker, Regions on sales comments and Commission column');
    const table = within(detail).getByRole('table', { name: 'What was done' });
    expect(within(table).getAllByRole('row').slice(1).map((row) => row.textContent)).toEqual([
      'Similar houses by the same brokera tab shows them.',
      'Regions on sales commentscomments have a region.',
      'Commission columnremoved.',
    ]);
    expect(within(detail).getByRole('link', { name: /^Drafts \(admin\)/ }).textContent).toBe('Drafts (admin)List listings still in draft');
  });

  it('BR-17, BR-45, BR-46: a picked entry shows every PR with its state and the plan items it finished', () => {
    const login = f.log.days[0]?.entries[0] ?? null;
    render(<LogScreen projectId={f.projectId} vm={{ ...f.log, selected: login }} pickers={f.pickers} />);

    const detail = screen.getByRole('article');
    expect(within(detail).getByRole('link', { name: /#12 Add login/ })).toBeDefined();
    expect(within(detail).getByRole('link', { name: /#40 Session endpoint/ })).toBeDefined();
    expect(within(detail).getByRole('link', { name: 'Ship login' }).getAttribute('href')).toBe(`/projects/${f.projectId}/plans/items/i1`);
    expect(tagsIn(detail)).toEqual(expect.arrayContaining(['success:Merged', 'success:Finished']));
    expect(within(detail).getByText('Ali, Grace')).toBeDefined();
  });

  it('searches and filters by area, person and PR, and shows the filtered empty state', () => {
    render(<LogScreen projectId={f.projectId} vm={f.emptyLog} pickers={f.pickers} />);

    const filters = screen.getByRole('form', { name: 'Filter entries' });
    expect(within(filters).getByLabelText<HTMLInputElement>('Search').value).toBe('nothing here');
    expect(within(filters).getByLabelText<HTMLSelectElement>('Area').value).toBe('a1');
    expect(within(filters).getByLabelText('Person')).toBeDefined();
    expect(within(filters).getByLabelText('Pull request')).toBeDefined();
    expect(screen.getByText('No entries match these filters.')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Clear filters' })).toBeDefined();
  });

  it('prefills the entry edit form', () => {
    render(<EntryEditScreen projectId={f.projectId} entryId="e1" values={f.entryValues} pickers={f.pickers} update={formAction} remove={plainAction} />);

    expect(screen.getByLabelText<HTMLTextAreaElement>('What was done').value).toBe(f.entryValues.description);
    expect(screen.getByLabelText<HTMLTextAreaElement>('Pull request links').value).toBe(f.entryValues.prUrls);
    // BR-44: the linked issue comes back ticked with its notes.
    expect(screen.getByLabelText<HTMLInputElement>('Crash on save').checked).toBe(true);
    expect(screen.getByLabelText<HTMLTextAreaElement>('Issue — Crash on save').value).toBe('Crash when saving');
    expect(screen.getByLabelText<HTMLInputElement>(/This fixes it — Crash on save/).checked).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>('Grace').checked).toBe(true);
    expectHeadingOrder();
  });
});

describe('issues', () => {
  it('BR-31: shows every deadline state with its colour and label', () => {
    render(<IssuesScreen projectId={f.projectId} open={f.issues.slice(0, 2)} resolved={f.issues.slice(2)} />);

    expect(tagsIn(document.body)).toEqual([
      'danger:Urgent', 'danger:3 days overdue', 'neutral:Open',
      'warning:High', 'warning:Due tomorrow', 'warning:In progress',
      'neutral:Low', 'danger:Resolved 2 days late', 'success:Resolved',
    ]);
    expect(screen.getByRole('link', { name: /Open link/ }).getAttribute('rel')).toBe('noopener noreferrer');
    expectHeadingOrder();
  });

  it('BR-37: filters and sorts by priority from a plain GET form', () => {
    render(<IssuesScreen projectId={f.projectId} open={f.issues.slice(0, 2)} resolved={[]} controls={{ priority: 'urgent', sortBy: 'priority' }} />);

    const controls = screen.getByRole('form', { name: 'Filter and sort issues' });
    expect(within(controls).getByLabelText<HTMLSelectElement>('Priority').value).toBe('urgent');
    expect(within(controls).getByLabelText<HTMLSelectElement>('Sort by').value).toBe('priority');
    expect(screen.getByRole('link', { name: 'Clear' })).toBeDefined();
  });

  it('BR-37: the issue form offers the four priorities', () => {
    render(
      <IssueScreen projectId={f.projectId} issue={f.issueDetail} history={f.openIssueHistory} pickers={f.pickers} update={formAction} setStatus={plainAction} remove={plainAction} />,
    );

    const select = screen.getByLabelText<HTMLSelectElement>('Priority');
    expect([...select.options].map((o) => o.text)).toEqual(['Urgent', 'High', 'Medium', 'Low']);
  });

  it('shows empty tables', () => {
    render(<IssuesScreen projectId={f.projectId} open={[]} resolved={[]} />);

    expect(screen.getAllByText('No issues.')).toHaveLength(2);
    expect(screen.queryByRole('heading', { name: /Not scheduled yet/ })).toBeNull();
  });

  it('BR-54: lists open GitHub issues not copied yet, with what each lacks', () => {
    const waiting = [{ url: 'https://github.com/acme/app/issues/7', title: 'Camera zoom', missing: 'an assignee and a Target date or Week', repository: 'acme/app' }];
    render(<IssuesScreen projectId={f.projectId} open={[]} resolved={[]} waiting={waiting} />);

    expect(screen.getByRole('heading', { name: 'Not scheduled yet (1)' })).toBeDefined();
    expect(screen.getByRole('link', { name: /Camera zoom/ }).getAttribute('href')).toBe('https://github.com/acme/app/issues/7');
    expect(screen.getByText('needs an assignee and a Target date or Week')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expectHeadingOrder();
  });

  it('BR-54: the owner sets a waiting issue’s assignee, Target date and Priority from the list', () => {
    const waiting = [{ url: 'https://github.com/acme/app/issues/7', title: 'Camera zoom', missing: 'an assignee', repository: 'acme/app' }];
    const schedule = { assignees: [{ value: 'sam-dev', label: 'Sam (sam-dev)' }], repositories: ['acme/api', 'acme/app'], save: formAction };
    render(<IssuesScreen projectId={f.projectId} open={[]} resolved={[]} waiting={waiting} schedule={schedule} />);

    const form = screen.getByRole('form', { name: 'Schedule Camera zoom' });
    expect(within(form).getByDisplayValue('https://github.com/acme/app/issues/7')).toBeDefined();
    expect(within(form).getByLabelText('Assignee')).toBeDefined();
    expect(within(form).getByLabelText('Target date')).toBeDefined();
    expect(within(form).getByLabelText('Priority')).toBeDefined();
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDefined();
    expect(within(screen.getByRole('list', { name: 'Issues not scheduled yet' })).getAllByRole('listitem')).toHaveLength(1);
  });

  it('BR-64: the owner can move a waiting issue, or open a part of it in another repository', () => {
    const waiting = [{ url: 'https://github.com/acme/app/issues/7', title: 'Camera zoom', missing: 'an assignee', repository: 'acme/app' }];
    const schedule = { assignees: [{ value: 'sam-dev', label: 'Sam (sam-dev)' }], repositories: ['acme/api', 'acme/app'], save: formAction };
    render(<IssuesScreen projectId={f.projectId} open={[]} resolved={[]} waiting={waiting} schedule={schedule} />);

    const form = screen.getByRole('form', { name: 'Schedule Camera zoom' });
    const repository = within(form).getByLabelText<HTMLSelectElement>('Repository (change to move)');
    expect(repository.value).toBe('acme/app');
    expect([...repository.options].map((option) => option.value)).toEqual(['acme/api', 'acme/app']);
    const also = within(form).getByLabelText<HTMLSelectElement>('Also open in');
    expect([...also.options].map((option) => option.value)).toEqual(['', 'acme/api']);
    expect(within(form).queryByLabelText('Assignee there')).toBeNull();
    fireEvent.change(also, { target: { value: 'acme/api' } });
    expect(within(form).getByLabelText('Assignee there')).toBeDefined();
  });

  it('BR-27: the issue form has the required fields', () => {
    render(
      <IssueScreen projectId={f.projectId} issue={f.issueDetail} history={f.openIssueHistory} pickers={f.pickers} update={formAction} setStatus={plainAction} remove={plainAction} />,
    );

    expect(screen.getByLabelText<HTMLInputElement>('Assigned')).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>('Deadline')).toBeDefined();
    expect(screen.getByRole('group', { name: 'Assignees' })).toBeDefined();
    expectHeadingOrder();
  });

  it('BR-44: an open issue cannot be resolved on its own — only by logging the fix', () => {
    render(
      <IssueScreen projectId={f.projectId} issue={f.issueDetail} history={f.openIssueHistory} pickers={f.pickers} update={formAction} setStatus={plainAction} remove={plainAction} />,
    );

    expect(screen.queryByRole('button', { name: 'Resolve issue' })).toBeNull();
    expect(screen.queryByLabelText('Resolved on')).toBeNull();
    expect(screen.getByText(/log the work that fixes it/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Mark in progress' })).toBeDefined();
    expectHeadingOrder();
  });

  it('BR-27: an issue shows its description with line breaks, and the form is prefilled', () => {
    render(
      <IssueScreen projectId={f.projectId} issue={f.issueDetail} history={f.openIssueHistory} pickers={f.pickers} update={formAction} setStatus={plainAction} remove={plainAction} />,
    );

    const shown = screen.getByText(/Saving a listing with more than 10 photos/, { selector: 'p' });
    expect(shown.textContent).toContain('\n');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Description').value).toBe(f.issueDetail.form.description);
  });

  it('BR-27: no description, no empty paragraph', () => {
    render(
      <IssueScreen projectId={f.projectId} issue={f.resolvedIssueDetail} history={f.resolvedIssueHistory} pickers={f.pickers} update={formAction} setStatus={plainAction} remove={plainAction} />,
    );

    expect(screen.queryByText(/Saving a listing/, { selector: 'p' })).toBeNull();
  });

  it('BR-40: a resolved issue shows how it was resolved, linking to plan items, log entries and PRs', () => {
    render(
      <IssueScreen projectId={f.projectId} issue={f.resolvedIssueDetail} history={f.resolvedIssueHistory} pickers={f.pickers} update={formAction} setStatus={plainAction} remove={plainAction} />,
    );

    const section = screen.getByRole('region', { name: 'How it was resolved' });
    expect(within(section).getByText('Against the deadline').nextSibling?.textContent).toBe('2 days late');
    expect(within(section).getByRole('link', { name: 'Fix share links' }).getAttribute('href')).toBe(`/projects/${f.projectId}/plans/items/i9`);
    expect(within(section).getByRole('link', { name: 'Moved go.nestlyhousing.org to the new VM' }).getAttribute('href')).toBe(`/projects/${f.projectId}/log/e8/edit`);
    expect(within(section).getAllByRole('listitem').map((li) => li.querySelector('time')?.getAttribute('datetime'))).toEqual([
      '2026-11-02', '2026-11-03', '2026-11-05', '2026-11-05', '2026-11-05',
    ]);
    expect(tagsIn(section)).toContain('danger:Resolved 2 days late');
    // BR-44: the cause and fix from the log that closed it.
    expect(within(section).getAllByText('Share links pointed at the old API server').length).toBeGreaterThanOrEqual(2);
    expect(tagsIn(section)).toContain('success:Fixed it');
  });

  it('BR-40: an open issue shows its history so far, without a summary', () => {
    render(
      <IssueScreen projectId={f.projectId} issue={f.issueDetail} history={f.openIssueHistory} pickers={f.pickers} update={formAction} setStatus={plainAction} remove={plainAction} />,
    );

    const section = screen.getByRole('region', { name: 'History' });
    expect(within(section).queryByText('Against the deadline')).toBeNull();
    expect(within(section).getByRole('link', { name: 'Crash on save' })).toBeDefined();
  });

  it('BR-29: a resolved issue offers reopen and shows who resolved it', () => {
    render(
      <IssueScreen projectId={f.projectId} issue={f.resolvedIssueDetail} history={f.resolvedIssueHistory} pickers={f.pickers} update={formAction} setStatus={plainAction} remove={plainAction} />,
    );

    expect(screen.getByRole('button', { name: 'Reopen issue' })).toBeDefined();
    expect(screen.queryByLabelText('Resolved on')).toBeNull();
    expect(screen.getByText(/Resolved by #12 Add login/)).toBeDefined();
  });
});

describe('releases and notes', () => {
  it('BR-32: lists releases with their status', () => {
    render(<ReleasesScreen projectId={f.projectId} releases={f.releases} />);

    expect(tagsIn(document.body)).toEqual(['neutral:Planned', 'success:Released']);
    expectHeadingOrder();
  });

  it('shows the empty releases and notes states', () => {
    render(
      <>
        <ReleasesScreen projectId={f.projectId} releases={[]} />
      </>,
    );
    expect(screen.getByText('No releases yet.')).toBeDefined();
  });

  it('BR-32: a release shows linked PRs, notes and attached notes', () => {
    render(<ReleaseScreen projectId={f.projectId} release={f.releaseDetail} pickers={f.pickers} update={formAction} remove={plainAction} />);

    expect(screen.getByRole('link', { name: /#12 Add login/ })).toBeDefined();
    expect(screen.getByLabelText('Release notes').textContent.trim()).toBe('Highlights: sign-in with GitHub.');
    expect(screen.getByRole('link', { name: 'Rollout checklist' })).toBeDefined();
    expectHeadingOrder();
  });

  it('the new release form starts planned', () => {
    render(<NewReleaseScreen projectId={f.projectId} pickers={f.pickers} create={formAction} />);

    expect(screen.getByLabelText<HTMLSelectElement>('Status').value).toBe('planned');
    expectHeadingOrder();
  });

  it('BR-33: a note renders its Markdown with HTML shown as text; BR-35 its release and PR', () => {
    render(<NoteScreen projectId={f.projectId} note={f.note} remove={plainAction} />);

    expect(screen.getByLabelText('Note body').textContent).toContain('<script>alert(1)</script>');
    expect(document.querySelector('script')).toBeNull();
    expect(screen.getByRole('link', { name: '1.4.0' })).toBeDefined();
    expectHeadingOrder();
  });

  it('lists notes, or the empty state', () => {
    const { rerender } = render(<NotesScreen projectId={f.projectId} notes={f.notes} />);
    expect(screen.getByRole('link', { name: 'Rollout checklist' })).toBeDefined();

    rerender(<NotesScreen projectId={f.projectId} notes={[]} />);
    expect(screen.getByText('No notes yet.')).toBeDefined();
  });

  it('BR-34: the note editor has existing links plus two blank rows', () => {
    render(<NoteEditScreen projectId={f.projectId} title="Edit note" values={f.noteValues} pickers={f.pickers} save={formAction} />);

    expect(screen.getByLabelText<HTMLInputElement>('Link 1 URL').value).toBe('https://docs.example.com/runbook');
    expect(screen.getByLabelText<HTMLInputElement>('Link 3 URL').value).toBe('');
    expect(screen.queryByLabelText('Link 4 URL')).toBeNull();
    expectHeadingOrder();
  });
});

describe('reports', () => {
  it('R-02: previews the report model and links both exports', () => {
    render(<ReportsScreen projectId={f.projectId} vm={f.reports} saveNote={formAction} />);

    const preview = screen.getByRole('article', { name: 'Report preview' });
    expect(within(preview).getByRole('heading', { level: 2 }).textContent).toBe('Weekly report');
    expect(within(preview).getByText('Short week: public holiday on Friday.')).toBeDefined();
    expect(tagsIn(preview)).toEqual(['success:Done', 'danger:Fixed 4 days late', 'danger:Blocked', 'danger:3 days overdue']);
    // D-19: sections are tables.
    expect(within(preview).getAllByRole('table').length).toBeGreaterThan(0);
    expect(within(preview).getByRole('cell', { name: 'Ali, Grace' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Export PDF' }).getAttribute('href')).toBe(f.reports.pdfHref);
    expect(screen.getByRole('link', { name: 'Export Markdown' }).getAttribute('href')).toBe(f.reports.markdownHref);
    expectHeadingOrder();
  });

  it('R-08: an empty report says no work was recorded', () => {
    render(<ReportsScreen projectId={f.projectId} vm={f.emptyReports} saveNote={formAction} />);

    expect(screen.getByText('No work recorded for this period.')).toBeDefined();
  });

  it('R-04: the report note is editable on the page', () => {
    render(<ReportsScreen projectId={f.projectId} vm={f.reports} saveNote={formAction} />);

    expect(screen.getByLabelText<HTMLTextAreaElement>('Note shown under the header').value).toBe(f.reports.note);
  });
});

describe('settings, people, pull requests', () => {
  it('BR-06: settings lists active areas to rename and archived ones to restore', () => {
    render(
      <SettingsScreen
        vm={f.settings}
        updateProject={formAction}
        createArea={formAction}
        renameArea={formAction}
        setAreaArchived={plainAction}
        reorderAreas={formAction}
        setProjectArchived={plainAction}
        linkGithub={formAction}
        syncGithub={formAction}
      />,
    );

    expect(screen.getAllByLabelText('Area name').map((input) => (input instanceof HTMLInputElement ? input.value : ''))).toEqual(['Frontend', 'Backend', 'Mobile']);
    expect(screen.getByLabelText<HTMLInputElement>('New area name').value).toBe('');
    expect(screen.getByRole('table', { name: 'Areas' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Restore Legacy' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Move Frontend up' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Archive project' })).toBeDefined();
    expectHeadingOrder();
  });

  it('BR-51, BR-54, BR-56: a linked project shows its last sync, Sync now and what waits on GitHub', () => {
    render(
      <SettingsScreen
        vm={f.linkedSettings}
        updateProject={formAction}
        createArea={formAction}
        renameArea={formAction}
        setAreaArchived={plainAction}
        reorderAreas={formAction}
        setProjectArchived={plainAction}
        linkGithub={formAction}
        syncGithub={formAction}
      />,
    );

    expect(screen.getByLabelText<HTMLInputElement>('Project number').value).toBe('3');
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeDefined();
    expect(screen.getByText(/Last sync 10 Nov, 09:30/)).toBeDefined();
    expect(screen.getByRole('link', { name: /Offline mode/ }).getAttribute('href')).toBe('https://github.com/acme/app/issues/7');
    expectHeadingOrder();
  });

  it('BR-52: a person carries a GitHub login', () => {
    render(<PeopleScreen people={f.people} create={formAction} rename={formAction} setArchived={plainAction} />);

    expect(screen.getByLabelText<HTMLInputElement>('GitHub login of Ali').value).toBe('ali-dev');
  });

  it('BR-62: a member sees people and their logins but cannot add, rename or archive them', () => {
    render(<PeopleScreen people={f.people} create={formAction} rename={formAction} setArchived={plainAction} canManage={false} />);

    expect(screen.getByText('ali-dev')).toBeDefined();
    expect(screen.queryByLabelText('GitHub login of Ali')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add person' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive Ali' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Restore Former Dev' })).toBeNull();
  });

  it('BR-62: the owner invites members and sees when each last signed in', () => {
    const members = [
      { id: 'm1', githubLogin: 'Sam-Dev', invitedOn: '27 Dec 2026', lastSignedIn: '28 Dec 2026' },
      { id: 'm2', githubLogin: 'lee', invitedOn: '28 Dec 2026', lastSignedIn: null },
    ];
    const choices = {
      organisation: {
        accounts: [
          { login: 'kasim', name: 'Kasim', avatarUrl: 'https://avatars.githubusercontent.com/u/1', profileUrl: 'https://github.com/kasim', standing: 'owner' as const },
          { login: 'sam', name: 'Sam Okello', avatarUrl: null, profileUrl: 'https://github.com/sam', standing: 'invitable' as const },
        ],
        problem: null,
      },
      lookup: { query: 'lee', account: { login: 'lee', name: null, avatarUrl: null, profileUrl: 'https://github.com/lee', standing: 'member' as const }, problem: null },
    };
    render(<MembersScreen members={members} choices={choices} invite={formAction} remove={plainAction} />);

    const organisation = screen.getByRole('list', { name: 'Organisation members' });
    expect(within(organisation).getByText('Sam Okello')).toBeDefined();
    expect(within(organisation).getByText('You (owner)')).toBeDefined();
    expect(within(organisation).getAllByRole('button', { name: 'Invite' })).toHaveLength(1);
    expect(within(screen.getByRole('form', { name: 'Invite sam' })).getByDisplayValue('sam')).toBeDefined();
    const found = screen.getByRole('list', { name: 'Found account' });
    expect(within(found).getByText('Member')).toBeDefined();
    expect(within(found).getByRole('link', { name: /@lee/ }).getAttribute('href')).toBe('https://github.com/lee');
    expect(screen.getByRole('form', { name: 'Find a GitHub account' }).getAttribute('method')).toBe('get');
    const lee = screen.getByRole('row', { name: /lee/ });
    expect(within(lee).getAllByRole('cell').slice(0, 3).map((cell) => cell.textContent)).toEqual(['lee', '28 Dec 2026', 'Not yet']);
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
    expectHeadingOrder();
  });

  it('BR-06: people can be renamed, archived and restored', () => {
    render(<PeopleScreen people={f.people} create={formAction} rename={formAction} setArchived={plainAction} />);

    expect(screen.getByRole('button', { name: 'Archive Ali' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Restore Former Dev' })).toBeDefined();
    expectHeadingOrder();
  });

  it('BR-24: pull requests can be refreshed and BR-36 deleted', () => {
    render(<PullRequestsScreen projectId={f.projectId} pullRequests={f.pullRequestRows} add={formAction} refresh={plainAction} remove={plainAction} />);

    expect(screen.getByRole('button', { name: 'Refresh from GitHub: #12' })).toBeDefined();
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(2);
    expectHeadingOrder();
  });
});

describe('markup validity', () => {
  it('never nests a form inside another form', () => {
    render(
      <>
        <SettingsScreen
          vm={f.settings}
          updateProject={formAction}
          createArea={formAction}
          renameArea={formAction}
          setAreaArchived={plainAction}
          reorderAreas={formAction}
          setProjectArchived={plainAction}
          linkGithub={formAction}
          syncGithub={formAction}
        />
        <PeopleScreen people={f.people} create={formAction} rename={formAction} setArchived={plainAction} />
        <PullRequestsScreen projectId={f.projectId} pullRequests={f.pullRequestRows} add={formAction} refresh={plainAction} remove={plainAction} />
      </>,
    );

    expect(document.querySelectorAll('form form')).toHaveLength(0);
  });
});

describe('dashboard layout and week plan', () => {
  it('shows the pulse: overdue in red and due soon in yellow, each with its words', () => {
    render(<DashboardScreen projectId={f.projectId} vm={f.dashboard} setStatus={plainAction} planToday={plainAction} />);

    const pulse = document.querySelector('dl[aria-label="At a glance"]');
    expect(pulse?.getAttribute('aria-label')).toBe('At a glance');
    expect([...(pulse?.querySelectorAll('div') ?? [])].map((tile) => `${tile.getAttribute('data-pulse-tone') ?? 'plain'}:${tile.textContent}`)).toEqual([
      'danger:Overdue2',
      'warning:Due soon1',
      'plain:Today1 / 2 done',
      'plain:Logged this week7',
    ]);
    expect(screen.getByText('1 of 2 done')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Log work' }).getAttribute('href')).toBe('#quick-log');
  });

  it('groups a week plan by day, Monday to Friday, showing empty days', () => {
    render(<PlansScreen projectId={f.projectId} vm={f.plans} pickers={f.pickers} createItem={formAction} setStatus={plainAction} />);

    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Monday 9 Nov 2026',
      'Tuesday 10 Nov 2026',
      'Wednesday 11 Nov 2026',
      'Thursday 12 Nov 2026',
      'Friday 13 Nov 2026',
    ]);
    expect(screen.getByText('Nothing due.')).toBeDefined();
  });
});
