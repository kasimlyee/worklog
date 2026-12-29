import { AppLink as Link } from './app-link.tsx';
import type { Option, Pickers } from '#src/ui/view-models/common.ts';
import type { FormAction, PlainAction } from '#src/ui/view-models/forms.ts';
import type { IssueDetailVM, IssueFormValues, IssueHistoryVM, IssueListControls, IssueVM } from '#src/ui/view-models/issues.ts';
import type { WaitingIssueVM } from '#src/ui/view-models/settings.ts';
import { IssueHistory } from './issue-history.tsx';
import { projectHref, reportIssueHref } from '#src/ui/routes.ts';
import { ActionButton } from './action-button.tsx';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { OpenQuickLog } from './entry-form.tsx';
import { ExternalLink } from './external-link.tsx';
import { ActionForm, CheckboxGroupField, HiddenField, SelectField, TextAreaField, TextField } from './form.tsx';
import { IssueTable } from './issue-table.tsx';
import { PageHeader, Section } from './page-header.tsx';
import { PersonList } from './person-list.tsx';
import { DeadlineLabel, StatusTag } from './status-tag.tsx';
import { lists as styles } from './lists.ts';
import { WaitingAlsoPart } from './waiting-also-part.tsx';

/** Product spec §6: issues with assignees, deadline state and a link out. */
const priorityOptions = [
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
] as const;

/** BR-54: Issue | Assignee | Target date | Priority | Save. */
// Wide screens: one line per issue. Medium: the title, then all its fields on one line. Phones: stacked.
const waitingColumns =
  'md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_8.75rem_minmax(0,0.8fr)_minmax(0,1.2fr)_auto] xl:grid-cols-[minmax(0,1fr)_9.5rem_10rem_9rem_6.5rem_10rem_4.5rem]';

/** BR-37: filter by priority and sort newest first, by priority or by deadline — a GET form, no JavaScript. */
function IssueControls({ projectId, controls }: { readonly projectId: string; readonly controls: IssueListControls }): React.JSX.Element {
  const isFiltered = controls.priority !== '' || controls.sortBy !== 'newest';
  return (
    <form method="get" className={styles.toolbar} aria-label="Filter and sort issues">
      <div>
        <label htmlFor="issues-priority">Priority</label>
        <select id="issues-priority" name="priority" defaultValue={controls.priority}>
          <option value="">All</option>
          {priorityOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="issues-sort">Sort by</label>
        <select id="issues-sort" name="sort" defaultValue={controls.sortBy}>
          <option value="newest">Newest first</option>
          <option value="deadline">Deadline</option>
          <option value="priority">Priority, then deadline</option>
        </select>
      </div>
      <button type="submit" data-size="small">
        Apply
      </button>
      {isFiltered ? <Link href={projectHref(projectId, 'issues')}>Clear</Link> : null}
    </form>
  );
}

export function IssuesScreen({
  projectId,
  open,
  resolved,
  controls = { priority: '', sortBy: 'newest' },
  planToday,
  waiting = [],
  schedule,
}: {
  readonly projectId: string;
  readonly open: readonly IssueVM[];
  readonly resolved: readonly IssueVM[];
  readonly controls?: IssueListControls;
  /** BR-54: open GitHub issues the sync has not copied yet. */
  readonly waiting?: readonly WaitingIssueVM[];
  /** BR-54: the owner schedules them from here; absent for members. */
  readonly schedule?: { readonly assignees: readonly Option[]; readonly repositories: readonly string[]; readonly save: FormAction };
  /** BR-38: absent at the weekend. */
  readonly planToday?: PlainAction;
}): React.JSX.Element {
  return (
    <div>
      <PageHeader
        title="Issues"
        description="Reminders for problems tracked elsewhere: who has it, and by when."
        actions={
          <Link className="button" data-variant="primary" href={reportIssueHref(projectId)}>
            Report on GitHub
          </Link>
        }
      />
      <IssueControls projectId={projectId} controls={controls} />
      <Section title="Open">
        <IssueTable issues={open} projectId={projectId} caption="Open issues by deadline" {...(planToday === undefined ? {} : { planToday })} />
      </Section>
      {waiting.length === 0 ? null : (
        <Section title={`Not scheduled yet (${String(waiting.length)})`}>
          <p className="mb-2 text-sm text-muted">
            Open on GitHub. Worklog copies each one once it has an assignee and a Target date or Week
            {schedule === undefined ? ', set on GitHub.' : ': set them here and Save writes them to GitHub.'}
          </p>
          {/* One row per issue; from medium screens up the owner's fields line up as columns. */}
          <div className="text-sm [&_button]:min-h-8 [&_button]:py-1 [&_input]:min-h-8 [&_input]:px-2 [&_input]:py-1 [&_select]:min-h-8 [&_select]:px-2 [&_select]:py-1" role="list" aria-label="Issues not scheduled yet">
            {schedule === undefined ? null : (
              <div aria-hidden="true" className={`hidden gap-2 border-b border-line pb-1 text-xs font-semibold uppercase text-muted md:grid ${waitingColumns}`}>
                <span className="md:hidden xl:block">Issue</span>
                <span>Repository</span>
                <span>Assignee</span>
                <span>Target date</span>
                <span>Priority</span>
                <span>Also open in</span>
                <span />
              </div>
            )}
            {waiting.map((item) => (
              <div key={item.url} role="listitem" className={`grid items-start gap-x-2 gap-y-1 border-b border-line py-1.5 ${schedule === undefined ? '' : waitingColumns}`}>
                <div className={schedule === undefined ? 'min-w-0' : 'min-w-0 md:col-span-full xl:col-span-1'}>
                  <ExternalLink href={item.url}>{item.title}</ExternalLink>
                  <div className="text-xs text-muted">needs {item.missing}</div>
                </div>
                {schedule === undefined ? null : (
                  <ActionForm action={schedule.save} submitLabel="Save" pendingLabel="Saving…" label={`Schedule ${item.title}`} layout="cells" submitVariant="secondary">
                    <HiddenField name="url" value={item.url} />
                    <SelectField
                      name="repository"
                      label="Repository (change to move)"
                      hideLabel="wide"
                      options={repositoryOptions(schedule.repositories, item.repository)}
                      defaultValue={item.repository}
                    />
                    <SelectField name="assignee" label="Assignee" hideLabel="wide" options={schedule.assignees} emptyLabel="Keep" />
                    <TextField name="targetDate" label="Target date" hideLabel="wide" type="date" />
                    <SelectField name="priority" label="Priority" hideLabel="wide" options={priorityOptions} emptyLabel="Keep" />
                    <WaitingAlsoPart
                      repositories={repositoryOptions(schedule.repositories, null).filter((option) => option.value !== item.repository)}
                      assignees={schedule.assignees}
                    />
                  </ActionForm>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}
      <Section title="Resolved">
        <IssueTable issues={resolved} projectId={projectId} caption="Resolved issues" />
      </Section>
    </div>
  );
}

function IssueFields({ pickers, values }: { readonly pickers: Pickers; readonly values: IssueFormValues }): React.JSX.Element {
  return (
    <>
      <TextField name="title" label="Short title" defaultValue={values.title} required maxLength={200} wide />
      <SelectField name="priority" label="Priority" options={priorityOptions} defaultValue={values.priority} />
      <TextAreaField
        name="description"
        label="Description"
        defaultValue={values.description}
        maxLength={2000}
        rows={4}
        hint="Optional. A short summary — the full report stays behind the link."
      />
      <TextField
        name="externalUrl"
        label="Link"
        type="url"
        defaultValue={values.externalUrl}
        hint="Jira, GitHub or the testing document. The full description stays there."
        wide
      />
      <TextField name="assignedOn" label="Assigned" type="date" defaultValue={values.assignedOn} required />
      <TextField name="deadline" label="Deadline" type="date" defaultValue={values.deadline} required />
      <SelectField name="areaId" label="Area" options={pickers.areas} defaultValue={values.areaId} emptyLabel="General (no area)" />
      <CheckboxGroupField name="personIds" legend="Assignees" options={pickers.people} defaultValues={values.personIds} />
    </>
  );
}

export function IssueScreen({
  projectId,
  issue,
  pickers,
  update,
  setStatus,
  remove,
  history,
}: {
  readonly projectId: string;
  readonly issue: IssueDetailVM;
  /** BR-40 */
  readonly history: IssueHistoryVM;
  readonly pickers: Pickers;
  readonly update: FormAction;
  readonly setStatus: PlainAction;
  readonly remove: PlainAction;
}): React.JSX.Element {
  return (
    <div>
      <PageHeader
        title={issue.title}
        description={
          <span className={styles.row}>
            <StatusTag status={issue.priorityTag} title="Priority" />
            <StatusTag status={issue.statusTag} />
            <DeadlineLabel status={issue.deadline} />
          </span>
        }
        actions={
          <>
            <Link href={projectHref(projectId, 'issues')}>Back to issues</Link>
            <Link href={projectHref(projectId, 'log', `issueId=${issue.id}`)}>Work logged</Link>
            {issue.status === 'resolved' ? null : <OpenQuickLog link={{ field: 'issueIds', id: issue.id }} label="Log work on this" />}
            <ConfirmDialog
              action={remove}
              triggerLabel="Delete"
              title="Delete this issue?"
              message="Plan items and entries that refer to it are kept, without the link."
              confirmLabel="Delete issue"
              fields={{ issueId: issue.id }}
            />
          </>
        }
      />
      <Section title="Summary">
        {issue.description === '' ? null : <p className={styles.description}>{issue.description}</p>}
        <div className={styles.meta}>
          <span>Assigned {issue.assignedLabel}</span>
          <span>Deadline {issue.deadlineLabel}</span>
          <PersonList people={issue.assignees} />
          {issue.area === null ? null : <span>{issue.area}</span>}
          {issue.externalUrl === null ? null : <ExternalLink href={issue.externalUrl}>Open the full issue</ExternalLink>}
          {issue.resolvedOnLabel === null ? null : <span>Resolved {issue.resolvedOnLabel}</span>}
          {issue.resolvedBy === null ? null : (
            <ExternalLink href={issue.resolvedBy.url}>
              Resolved by #{issue.resolvedBy.number} {issue.resolvedBy.title}
            </ExternalLink>
          )}
        </div>
      </Section>
      <IssueHistory projectId={projectId} history={history} />
      <Section title={issue.status === 'resolved' ? 'Reopen' : 'Progress'}>
        {issue.status === 'resolved' ? (
          <ActionButton action={setStatus} label="Reopen issue" fields={{ issueId: issue.id, status: 'open' }} />
        ) : (
          <div className={styles.stack}>
            {issue.status === 'open' ? (
              <div>
                <ActionButton action={setStatus} label="Mark in progress" fields={{ issueId: issue.id, status: 'in_progress' }} />
              </div>
            ) : (
              <div>
                <ActionButton action={setStatus} label="Back to open" fields={{ issueId: issue.id, status: 'open' }} />
              </div>
            )}
            {/* BR-44: closing happens in a log, with its cause and fix. */}
            <p className="muted">To close this issue, log the work that fixes it: tick “This fixes it” and say what the cause and fix were.</p>
          </div>
        )}
      </Section>
      <Section title="Edit">
        <ActionForm action={update} submitLabel="Save changes" label="Edit issue">
          <IssueFields pickers={pickers} values={issue.form} />
        </ActionForm>
      </Section>
    </div>
  );
}

/** BR-64: the project's repositories, always including the issue's own (as "owner/repo" labels shortened to the name). */
function repositoryOptions(repositories: readonly string[], current: string | null): readonly Option[] {
  const names = current === null || repositories.includes(current) ? repositories : [current, ...repositories];
  return names.map((name) => ({ value: name, label: name.split('/')[1] ?? name }));
}
