import 'server-only';
import * as z from 'zod';
import { ok } from '#src/lib/result.ts';
import type { Db } from '#src/server/db/client.ts';
import { isMediaKey, issueReportBody, mediaCounts, mediaKey, mediaProblem, mediaRules, type MediaKind } from '#src/server/domain/issue-report.ts';
import { repoKey, type RepoName } from '#src/server/domain/github-work.ts';
import type { GitHubClient } from '#src/server/github/client.ts';
import type { ItemFieldValue, WorkClient } from '#src/server/github/work.ts';
import { insertIssueReport, isReportedMedia } from '#src/server/repositories/issue-reports.ts';
import { selectMemberName } from '#src/server/repositories/members.ts';
import { selectProject } from '#src/server/repositories/projects.ts';
import { parseIsoDate } from '#src/server/domain/calendar.ts';
import { headObject, presignUrl, type R2Config } from '#src/server/storage/r2.ts';
import { conflict, invalid, notFound, parseInput, type ServiceResult } from './errors.ts';
import { isUuid } from './fields.ts';
import {
  assigneeLogin,
  assignees,
  fullName,
  issueTypes,
  kindInput,
  noteLinkedParts,
  openLinkedPart,
  priorityField,
  priorityInput,
  setProjectFields,
  targetDateField,
  type Assignee,
  type GitHubProject,
  type LinkedPart,
} from './github-issues.ts';
import { gitHubMessage } from './pull-requests.ts';

/*
 * BR-63: report an issue from Worklog. The browser uploads its image and video straight to
 * the private R2 bucket with presigned URLs; the issue is then opened on GitHub with
 * Worklog's token, put on the project's GitHub Project, and its files linked as Worklog
 * addresses that open only for signed-in users.
 */

export type IssueReportDeps = {
  readonly db: Db;
  readonly github: GitHubClient;
  readonly work: WorkClient;
  /** Null when R2 is not configured: no reports then. */
  readonly r2: R2Config | null;
  readonly appUrl: string;
  readonly ownerUserId: number;
  readonly ownerName: string;
  readonly fetch: typeof fetch;
  readonly now: () => Date;
  readonly newId: () => string;
};

const uploadMinutes = 15;
const viewMinutes = 10;

export type ReportForm =
  | { readonly available: true; readonly repositories: readonly string[]; readonly assignees: readonly Assignee[] }
  | { readonly available: false; readonly reason: string };

type LinkedProject = GitHubProject;

async function linkedProject(db: Db, projectId: string): Promise<LinkedProject | null> {
  const project = isUuid(projectId) ? await selectProject(db, projectId) : undefined;
  if (project === undefined || project.githubOwner === null || project.githubProjectNumber === null) {
    return null;
  }
  return { owner: project.githubOwner, number: project.githubProjectNumber };
}

/** What the report form offers: the GitHub Project's repositories, or why it cannot be used. */
export async function getReportForm(deps: IssueReportDeps, projectId: string): Promise<ReportForm> {
  if (deps.r2 === null) {
    return { available: false, reason: 'Reporting needs the R2 bucket (R2_ settings), which is not set up yet.' };
  }
  const project = await linkedProject(deps.db, projectId);
  if (project === null) {
    return { available: false, reason: 'Link this project to a GitHub Project in its settings first.' };
  }
  const repositories = await deps.work.fetchProjectRepositories(project.owner, project.number);
  if (!repositories.ok) {
    return { available: false, reason: gitHubMessage(repositories.error) };
  }
  return { available: true, repositories: repositories.value.map(fullName).sort(), assignees: await assignees(deps.db) };
}

const uploadInput = z.object({
  kind: z.enum(['image', 'video']),
  contentType: z.string().max(100),
  size: z.number().int(),
});

export type PreparedUpload = { readonly key: string; readonly uploadUrl: string; readonly contentType: string; readonly viewUrl: string };

const mediaUrl = (deps: Pick<IssueReportDeps, 'appUrl'>, key: string): string => `${deps.appUrl}/media/${key}`;

/**
 * A key and a 15-minute upload URL for one file, after checking its type and size, and the
 * Worklog address it will have once a report names it (for linking it in the description).
 */
export function prepareUpload(deps: IssueReportDeps, input: unknown): ServiceResult<PreparedUpload> {
  if (deps.r2 === null) {
    return conflict('Reporting is not set up yet.');
  }
  const parsed = parseInput(uploadInput, input);
  if (!parsed.ok) {
    return parsed;
  }
  const { kind, contentType, size } = parsed.value;
  const problem = mediaProblem(kind, contentType, size);
  if (problem !== null) {
    return invalid({ [kind]: problem });
  }
  const now = deps.now();
  const key = mediaKey(kind, contentType, deps.newId(), now);
  const uploadUrl = presignUrl(deps.r2, { method: 'PUT', key, contentType, expiresSeconds: uploadMinutes * 60, now });
  return ok({ key, uploadUrl, contentType, viewUrl: mediaUrl(deps, key) });
}

const reportInput = z.object({
  repository: z.string().trim().min(1, 'Choose a repository.'),
  title: z.string().trim().min(1, 'Enter a title.').max(256, 'A title is at most 256 characters.'),
  description: z.string().trim().max(10000, 'A description is at most 10,000 characters.').default(''),
  /** BR-63: the counts are checked below, so their message lands on the image or video field. */
  imageKeys: z.array(z.string().trim()).max(50).default([]),
  videoKeys: z.array(z.string().trim()).max(50).default([]),
  assignee: z.string().trim().default(''),
  targetDate: z.string().trim().default(''),
  priority: priorityInput,
  kind: kindInput,
  /** BR-64: more repositories to open the same work in. */
  alsoIn: z.array(z.string().trim()).max(10).default([]),
});

/** Fields only the owner sets: triage stays with the lead; members' reports wait for it. */
const ownerOnly = ['assignee', 'targetDate', 'priority'] as const;

/** BR-64: the assignee for an extra repository is sent as `alsoAssignee:<owner/repo>`. */
const alsoAssigneeField = (repository: string): string => `alsoAssignee:${repository}`;

/**
 * `assigned`, `dated` and `prioritised` are null when nothing was asked for, else whether
 * GitHub took it. The sync copies the issue once it has an assignee and a date (BR-54).
 */
export type ReportedIssue = {
  readonly url: string;
  readonly onProject: boolean;
  readonly assigned: boolean | null;
  readonly dated: boolean | null;
  readonly prioritised: boolean | null;
  /** Whether GitHub set the issue type; null when none was chosen. */
  readonly typed: boolean | null;
  /** BR-64: the same work opened in the other chosen repositories. */
  readonly parts: readonly LinkedPart[];
};

async function reporterName(deps: IssueReportDeps, githubUserId: string): Promise<string> {
  if (githubUserId === String(deps.ownerUserId)) {
    return deps.ownerName;
  }
  return (await selectMemberName(deps.db, githubUserId)) ?? 'a Worklog member';
}

/** Why an uploaded file cannot be used, or null. */
async function uploadProblem(deps: IssueReportDeps, r2: R2Config, kind: MediaKind, key: string): Promise<string | null> {
  if (!isMediaKey(kind, key) || (await isReportedMedia(deps.db, key))) {
    return `Attach the ${kind} again.`;
  }
  const stored = await headObject(r2, key, { fetch: deps.fetch, now: deps.now() });
  if (stored === null) {
    return `The ${kind} did not finish uploading. Attach it again.`;
  }
  return mediaProblem(kind, stored.contentType, stored.size);
}


/** BR-63: opens the issue on GitHub and puts it on the project's GitHub Project. */
export async function reportIssue(
  deps: IssueReportDeps,
  projectId: string,
  githubUserId: string,
  input: unknown,
): Promise<ServiceResult<ReportedIssue>> {
  const r2 = deps.r2;
  if (r2 === null) {
    return conflict('Reporting is not set up yet.');
  }
  const project = await linkedProject(deps.db, projectId);
  if (project === null) {
    return isUuid(projectId) && (await selectProject(deps.db, projectId)) !== undefined
      ? conflict('Link this project to a GitHub Project in its settings first.')
      : notFound;
  }
  const parsed = parseInput(reportInput, input);
  if (!parsed.ok) {
    return parsed;
  }
  const { repository, title, description, imageKeys, videoKeys, assignee, targetDate, priority, kind, alsoIn } = parsed.value;
  const raw: Readonly<Record<string, unknown>> = typeof input === 'object' && input !== null ? { ...input } : {};
  const alsoAssignee = (name: string): string => {
    const value = raw[alsoAssigneeField(name)];
    return typeof value === 'string' ? value.trim() : '';
  };
  if (githubUserId !== String(deps.ownerUserId)) {
    const set = ownerOnly.filter((name) => parsed.value[name] !== '');
    if (set.length > 0) {
      return invalid(Object.fromEntries(set.map((name) => [name, 'Only the owner sets this.'])));
    }
    if (alsoIn.some((name) => alsoAssignee(name) !== '')) {
      return invalid({ alsoIn: 'Only the owner assigns the other parts.' });
    }
  }
  const login = await assigneeLogin(deps.db, assignee);
  if (login === undefined) {
    return invalid({ assignee: 'Choose someone from the list.' });
  }
  const date = targetDate === '' ? null : parseIsoDate(targetDate);
  if (date === null && targetDate !== '') {
    return invalid({ targetDate: 'Enter a date.' });
  }
  const repositories = await deps.work.fetchProjectRepositories(project.owner, project.number);
  if (!repositories.ok) {
    return conflict(gitHubMessage(repositories.error));
  }
  const target = repositories.value.find((name) => repoKey(name) === repository.toLowerCase());
  if (target === undefined) {
    return invalid({ repository: 'Choose one of the project’s repositories.' });
  }
  const extras: { readonly target: RepoName; readonly assignee: string | null }[] = [];
  for (const name of alsoIn) {
    const other = repositories.value.find((candidate) => repoKey(candidate) === name.toLowerCase());
    if (other === undefined) {
      return invalid({ alsoIn: 'Choose the project’s repositories.' });
    }
    if (repoKey(other) === repoKey(target) || extras.some((extra) => repoKey(extra.target) === repoKey(other))) {
      continue;
    }
    const otherLogin = await assigneeLogin(deps.db, alsoAssignee(name));
    if (otherLogin === undefined) {
      return invalid({ alsoIn: `Choose someone from the list for ${fullName(other)}.` });
    }
    extras.push({ target: other, assignee: otherLogin });
  }
  const media = [...imageKeys.map((key) => ({ kind: 'image' as const, key })), ...videoKeys.map((key) => ({ kind: 'video' as const, key }))];
  const errors: Record<string, string> = {};
  for (const [kindName, keys] of [['image', imageKeys], ['video', videoKeys]] as const) {
    if (keys.length > mediaCounts[kindName]) {
      errors[kindName] = `Attach at most ${String(mediaCounts[kindName])} ${kindName}s.`;
    }
  }
  for (const [index, file] of media.entries()) {
    const problem = media.findIndex((other) => other.key === file.key) < index
      ? `Each ${file.kind} is attached once.`
      : await uploadProblem(deps, r2, file.kind, file.key);
    if (problem !== null && errors[file.kind] === undefined) {
      errors[file.kind] = problem;
    }
  }
  if (Object.keys(errors).length > 0) {
    return invalid(errors);
  }
  const body = issueReportBody({
    description,
    files: media.map((file) => ({ kind: file.kind, url: mediaUrl(deps, file.key) })),
    reporter: await reporterName(deps, githubUserId),
  });
  const type = kind === '' ? null : issueTypes[kind];
  const created = await deps.github.createIssue(target, {
    title,
    body,
    ...(login === null ? {} : { assignees: [login] }),
    ...(type === null ? {} : { type }),
  });
  if (!created.ok) {
    return conflict(created.error === 'forbidden' || created.error === 'not_found_or_no_access'
      ? 'Worklog’s GitHub token may not open issues in this repository (it needs Issues: read and write).'
      : gitHubMessage(created.error));
  }
  const added = await deps.github.addIssueToProject(project.owner, project.number, created.value.id);
  const fields: ItemFieldValue[] = [
    ...(date === null ? [] : [{ field: targetDateField, date }]),
    ...(priority === '' ? [] : [{ field: priorityField, option: priority }]),
  ];
  const set = await setProjectFields(deps.work, project, added.ok ? added.value : null, fields);
  const dated = date === null ? null : set.includes(targetDateField);
  const prioritised = priority === '' ? null : set.includes(priorityField);
  await insertIssueReport(deps.db, {
    projectId,
    repository: fullName(target),
    title,
    githubIssueUrl: created.value.url,
    reportedBy: githubUserId,
    media,
  });
  const assigned = login === null ? null : created.value.assignees.some((name) => name.toLowerCase() === login.toLowerCase());
  const typed = type === null ? null : created.value.type?.toLowerCase() === type.toLowerCase();
  const parts: LinkedPart[] = [];
  for (const extra of extras) {
    parts.push(await openLinkedPart(deps, project, extra, { url: created.value.url, title, body, type: created.value.type ?? type }, fields));
  }
  await noteLinkedParts(deps.github, { owner: target.owner, repo: target.repo, number: created.value.number }, parts);
  return ok({ url: created.value.url, onProject: added.ok, assigned, dated, prioritised, typed, parts });
}

/** BR-63: a 10-minute download URL for a reported file, or null for any other key. */
export async function mediaDownloadUrl(deps: Pick<IssueReportDeps, 'db' | 'r2' | 'now'>, key: string): Promise<string | null> {
  if (deps.r2 === null || !(isMediaKey('image', key) || isMediaKey('video', key)) || !(await isReportedMedia(deps.db, key))) {
    return null;
  }
  return presignUrl(deps.r2, { method: 'GET', key, expiresSeconds: viewMinutes * 60, now: deps.now() });
}

/** BR-63: the media rules as the form shows and pre-checks them. */
export const mediaLimits = {
  image: { accept: Object.keys(mediaRules.image.types), maxBytes: mediaRules.image.maxBytes, label: mediaRules.image.label, formats: 'JPEG, PNG, WebP or GIF', max: mediaCounts.image },
  video: { accept: Object.keys(mediaRules.video.types), maxBytes: mediaRules.video.maxBytes, label: mediaRules.video.label, formats: 'MP4, MOV or WebM', max: mediaCounts.video },
} as const;
