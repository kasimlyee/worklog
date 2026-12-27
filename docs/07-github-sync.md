# 07 — GitHub sync

Status: **Built** (2026-12-22) · Rules BR-51…BR-56 in `01-product-spec.md` §4.9

GitHub holds the work. Worklog copies it, read-only, and keeps what GitHub has no place for: quick logs (deployments, Play Store, planning), releases, notes and the reports.

## The workflow it expects

1. Every task is an issue on the product's GitHub Project, with an assignee and a **Target date** or **Week**.
2. Every issue is finished by a pull request that names it: `Fixes #12`, or `Fixes owner/repo#12` across repositories. Its description has `**Issue:**`, `**Cause:**` and `**Fix:**` lines.
3. The merge closes the issue and the project moves it to Done. GitHub only closes named issues on merges into the default branch, so repositories that merge work into `dev`/`development` run the `close-linked-issues` workflow.

## Project fields

| Field | Values | Used for |
|---|---|---|
| Status | Todo · In Progress · Blocked · Done | the issue (open / in progress) and its plan item (planned / in progress / blocked) |
| Area | FE · BE · General | the area, created in the project when missing |
| Priority | Urgent · High · Medium · Low | the priority (medium when unset) |
| Start date | date | the assigned date (else the day the issue was opened) |
| Target date | date | the deadline, and the day plan when there is no Week |
| Week | 1-week iteration starting Monday | the week plan; the deadline is its Friday when there is no Target date |

Field names are matched without regard to case. Other fields are ignored.

## What one sync does

For a project linked to a GitHub Project (settings → GitHub), in one transaction:

0. **Renamed repositories.** Repositories that notd's rows or the pull requests name but the GitHub Project does not are looked up on GitHub, which follows renames. Rows under an old name take the current one (BR-61), so issues and pull requests keep matching.
1. **Issues.** Each issue on the GitHub Project is matched by GitHub id, or by an issue here whose link is the GitHub issue (it is taken over), and its title, description (first paragraph), area, priority, assignees and dates are brought in line. A new open issue without an assignee or a date waits (BR-54). A closed issue is copied only if it closed on or after the project's first day.
2. **Plans.** An issue with a Week or Target date has one plan item, moved (with history) when its dates change. Its status follows the Status field until a log finishes it.
3. **Pull requests.** Each pull request merged on or after the first day in the GitHub Project's linked repositories becomes one log entry (BR-55). It fixes the issues it names, which resolves them and finishes their plan items, exactly like a log written here. Issues it names that live in another project get an entry there too.
4. **Closed without a pull request.** An issue closed on GitHub that is still open here is closed by a log entry on the day it closed.

Each run is recorded (`github_sync_runs`): when, what it added, what waits, and the reason when it failed. A failed run rolls back.

Copied rows keep their GitHub id (`github_id`) and cannot be edited, moved or deleted here (the services refuse with "This comes from GitHub…").

## Running it

- **Every 10 minutes:** `netlify/functions/github-sync.mts` (a Netlify scheduled function, published deploys only) calls `POST /api/github-sync` with `Authorization: Bearer $GITHUB_SYNC_SECRET`. The route syncs every linked project.
- **Sync now:** the button in the project's settings.

## Moving a GitHub Project to another notd project

Copied rows belong to the project that copied them. To have another project follow the same
GitHub Project: unlink the old project (empty the three link fields), run
`removeGithubCopies` on it (BR-57; it refuses if the project holds anything written here),
link the new project, and sync. The new project copies the work again from `githubSince`.

## Configuration

| Variable | Purpose |
|---|---|
| `GITHUB_PR_TOKEN` | The read-only fine-grained token. For the sync it also needs, on the organisation: **Projects: read**; on the repositories: **Issues: read**, **Pull requests: read**, **Metadata: read**. |
| `GITHUB_ALLOWED_ORGS` | Organisations a project may follow (BR-22). |
| `GITHUB_SYNC_SECRET` | At least 32 characters, shared by the scheduled function and the route. Without it the route answers 404 and only Sync now works. |
