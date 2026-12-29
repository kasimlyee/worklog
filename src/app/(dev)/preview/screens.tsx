import * as f from '#src/ui/fixtures/fixtures.ts';
import { DashboardScreen } from '#src/ui/components/dashboard-screen.tsx';
import { QuickLog } from '#src/ui/components/entry-form.tsx';
import { IssueReportForm } from '#src/ui/components/issue-report-form.tsx';
import { IssueScreen, IssuesScreen } from '#src/ui/components/issue-screens.tsx';
import { EntryEditScreen, LogScreen } from '#src/ui/components/log-screen.tsx';
import { NoteEditScreen, NoteScreen, NotesScreen } from '#src/ui/components/note-screens.tsx';
import { PlanItemScreen } from '#src/ui/components/plan-item-screen.tsx';
import { PlansScreen } from '#src/ui/components/plans-screen.tsx';
import { ProjectsScreen } from '#src/ui/components/projects-screen.tsx';
import { NewReleaseScreen, ReleaseScreen, ReleasesScreen } from '#src/ui/components/release-screens.tsx';
import { ReportsScreen } from '#src/ui/components/reports-screen.tsx';
import { PageHeader } from '#src/ui/components/page-header.tsx';
import { PeopleScreen, PullRequestsScreen, SettingsScreen } from '#src/ui/components/settings-screens.tsx';
import { SignInScreen } from '#src/ui/components/sign-in-screen.tsx';
import { previewFormAction as form, previewPlainAction as plain, previewMarkdown, previewPrepareUpload } from './actions.ts';

/** `bare`: no app shell. `global`: not inside a project, so no project navigation. */
type Preview = { readonly element: React.JSX.Element; readonly bare?: boolean; readonly global?: boolean };

const id = f.projectId;

/** Every screen of product spec §6, in its main fixture states (docs/04 §2.4). */
export const screens: Readonly<Record<string, Preview>> = {
  'sign-in': { element: <SignInScreen notice="expired" />, bare: true },
  projects: { element: <ProjectsScreen overview={f.overview} createProject={form} />, global: true },
  'projects-empty': { element: <ProjectsScreen overview={f.emptyOverview} createProject={form} />, global: true },
  dashboard: {
    element: (
      <>
        <QuickLog action={form} pickers={f.pickers} today={f.today} projectId={id} />
        <DashboardScreen projectId={id} vm={f.dashboard} setStatus={plain} planToday={plain} />
      </>
    ),
  },
  'dashboard-empty': { element: <DashboardScreen projectId={id} vm={f.emptyDashboard} setStatus={plain} planToday={plain} /> },
  plans: { element: <PlansScreen projectId={id} vm={f.plans} pickers={f.pickers} createItem={form} setStatus={plain} /> },
  'plans-weekend': { element: <PlansScreen projectId={id} vm={f.weekendDayPlan} pickers={f.pickers} createItem={form} setStatus={plain} /> },
  'plan-item': {
    element: <PlanItemScreen projectId={id} item={f.planItemDetail} pickers={f.pickers} update={form} move={form} setStatus={plain} remove={plain} />,
  },
  log: { element: <LogScreen projectId={id} vm={f.log} pickers={f.pickers} /> },
  'log-empty': { element: <LogScreen projectId={id} vm={f.emptyLog} pickers={f.emptyPickers} /> },
  'entry-edit': { element: <EntryEditScreen projectId={id} entryId="e1" values={f.entryValues} pickers={f.pickers} update={form} remove={plain} /> },
  issues: { element: <IssuesScreen projectId={id} open={f.issues.slice(0, 2)} resolved={f.issues.slice(2)} /> },
  'issue-report': {
    element: (
      <>
      <PageHeader title="Report an issue" />
      <IssueReportForm
        repositories={['acme/Admin', 'acme/media', 'acme/brokers', 'acme/app', 'acme/server', 'acme/roofs_android_client'].map((name) => ({ value: name, label: name }))}
        limits={{
          image: { accept: ['image/png'], maxBytes: 10_000_000, label: '10 MB', formats: 'PNG', max: 10 },
          video: { accept: ['video/mp4'], maxBytes: 100_000_000, label: '100 MB', formats: 'MP4', max: 3 },
        }}
        owner={{ assignees: [{ value: 'sam-dev', label: 'Sam (sam-dev)' }] }}
        prepare={previewPrepareUpload}
        preview={previewMarkdown}
        report={form}
      />
      </>
    ),
  },
  'issues-waiting': {
    element: (
      <IssuesScreen
        projectId={id}
        open={f.issues.slice(0, 2)}
        resolved={[]}
        waiting={[
          { url: 'https://github.com/acme/app/issues/7', title: 'Marketing Roofs on Nestly', missing: 'an assignee and a Target date or Week', repository: 'acme/app' },
          { url: 'https://github.com/acme/app/issues/8', title: 'Search under tours redirects to Explore instead of keeping the tour results until the client clears them', missing: 'a Target date or Week', repository: 'acme/app' },
        ]}
        schedule={{ assignees: [{ value: 'sam-dev', label: 'Sam (sam-dev)' }], repositories: ['acme/api', 'acme/app', 'acme/brokers'], save: form }}
      />
    ),
  },
  issue: {
    element: <IssueScreen projectId={id} issue={f.issueDetail} history={f.openIssueHistory} pickers={f.pickers} update={form} setStatus={plain} remove={plain} />,
  },
  'issue-resolved': {
    element: (
      <IssueScreen projectId={id} issue={f.resolvedIssueDetail} history={f.resolvedIssueHistory} pickers={f.pickers} update={form} setStatus={plain} remove={plain} />
    ),
  },
  releases: { element: <ReleasesScreen projectId={id} releases={f.releases} /> },
  'release-new': { element: <NewReleaseScreen projectId={id} pickers={f.pickers} create={form} /> },
  release: { element: <ReleaseScreen projectId={id} release={f.releaseDetail} pickers={f.pickers} update={form} remove={plain} /> },
  notes: { element: <NotesScreen projectId={id} notes={f.notes} /> },
  note: { element: <NoteScreen projectId={id} note={f.note} remove={plain} /> },
  'note-edit': { element: <NoteEditScreen projectId={id} title="Edit note" values={f.noteValues} pickers={f.pickers} save={form} /> },
  reports: { element: <ReportsScreen projectId={id} vm={f.reports} saveNote={form} /> },
  'reports-monthly': { element: <ReportsScreen projectId={id} vm={f.monthlyReports} saveNote={form} /> },
  'reports-empty': { element: <ReportsScreen projectId={id} vm={f.emptyReports} saveNote={form} /> },
  settings: {
    element: (
      <SettingsScreen
        vm={f.settings}
        updateProject={form}
        createArea={form}
        renameArea={form}
        setAreaArchived={plain}
        reorderAreas={form}
        setProjectArchived={plain}
        linkGithub={form}
        syncGithub={form}
      />
    ),
  },
  'settings-github': {
    element: (
      <SettingsScreen
        vm={f.linkedSettings}
        updateProject={form}
        createArea={form}
        renameArea={form}
        setAreaArchived={plain}
        reorderAreas={form}
        setProjectArchived={plain}
        linkGithub={form}
        syncGithub={form}
      />
    ),
  },
  people: { element: <PeopleScreen people={f.people} workload={f.workload} create={form} rename={form} setArchived={plain} />, global: true },
  'pull-requests': {
    element: <PullRequestsScreen projectId={id} pullRequests={f.pullRequestRows} notice="That pull request is in use." add={form} refresh={plain} remove={plain} />,
  },
};
