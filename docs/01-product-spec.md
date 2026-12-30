# 01 — Product Specification

Status: **Approved for build** · Owner: Kasim

This document defines *what* Worklog does. *How* it is built is in `02-architecture.md`. Every business rule has an ID (`BR-xx`) so tests can name the rule they prove.

---

## 1. Purpose

Worklog is the owner's notebook for running engineering work across several projects, shared with the people the owner invites (BR-62):

1. Plan work by day, week and month.
2. Assign plan items and issues to developers and track them against dates.
3. Log what was actually done, grouped by the PR it came from.
4. Keep releases and supporting notes next to the work.
5. Export a clean report for anyone who needs it, without giving them access.

## 2. Scope

### In scope
- Multiple projects, each fully separate (own dashboard, areas, reports).
- Developer names as plain labels (no accounts).
- GitHub PR titles and states fetched from a pasted link.
- Issues, plans and merged pull requests copied from a GitHub Project (section 4.9).
- Daily, weekly and monthly reports exported as PDF and Markdown.

### Out of scope (non-goals)
These are deliberate. A feature request that falls here needs this document changed first.

- Multiple users, organisations, roles, sharing or comments.
- Copying full issue descriptions — those stay in Jira, GitHub or the testing document. An issue may carry a short description (BR-27), not a copy of the original.
- File attachments or uploads of any kind.
- Saving exported reports. Exports are generated on demand, as often as needed.
- Time tracking in hours, story points, sprints, boards, custom fields.
- Notifications, email, or anything that contacts other people.
- Writing to GitHub. The app only reads.

## 3. Glossary

| Term | Meaning |
|---|---|
| **Project** | A product or engagement. Everything else belongs to exactly one project, except people. |
| **Area** | A section of a project's work, e.g. Frontend, Backend, Mobile, Infra. Defined per project. |
| **Person** | A developer's name, used as a label. Shared across projects. |
| **Plan** | A container of planned work for one period: a day, a week or a month. |
| **Plan item** | One planned piece of work with a due date and assignees. |
| **Entry** | One piece of work actually done, on a specific date. The source of all reports. |
| **Pull request (PR)** | A GitHub PR referenced by URL; its title and state are fetched and stored. |
| **Issue** | A reminder record for a problem reported elsewhere: short title, link, assignees, deadline. |
| **Release** | A version of the project with a date, status, notes and linked PRs. |
| **Note** | A Markdown page written in the app, optionally with external links. |
| **Report note** | An optional short paragraph Kasim writes at the top of a specific report. |
| **Working day** | Monday to Friday. |
| **Today** | The current calendar date in the app time zone (`Africa/Kampala`). |

## 4. Business rules

### 4.1 Time and calendar

- **BR-01** All business dates (work date, due date, deadline, release date) are **calendar dates without time**, interpreted in the app time zone `Africa/Kampala` (configured, not hard-coded).
- **BR-02** "Today" is always computed in the app time zone, never from the server's clock zone. Netlify runs in UTC; the difference matters between 21:00 and 00:00 UTC.
- **BR-03** Working days are Monday to Friday. Public holidays are not modelled.
- **BR-04** The *next working day* after a date is the first following Monday–Friday date. After Friday it is Monday; after Saturday it is Monday.

### 4.2 Projects, areas, people

- **BR-05** Project names are unique. Area names are unique within a project. Person names are unique.
- **BR-06** Projects, areas and people are **archived, never deleted**, so old reports keep their names. Archived items disappear from pickers but remain in history and reports.
- **BR-07** Areas have a display order chosen by the user. Reports list areas in that order.

### 4.3 Plans and plan items

- **BR-08** A plan belongs to one project and has a horizon: `day`, `week` or `month`.
  - A day plan covers one working day.
  - A week plan starts on a Monday and covers Monday–Friday.
  - A month plan starts on the 1st and covers the calendar month.
- **BR-09** At most one plan exists per project, horizon and period.
- **BR-10** A plan item has a title, an optional area, zero or more assignees, a due date and a status: `planned`, `in_progress`, `done` or `blocked`.
- **BR-11** A plan item's due date must fall inside its plan's period.
- **BR-12** A plan item may reference an issue it works on.
- **BR-13** **Overdue:** a plan item that is not `done` is overdue when *today* is on or after the next working day after its due date. Overdue is **calculated, never stored**.
  - Example: due Friday → overdue from Monday. Due Tuesday → overdue from Wednesday.
- **BR-14** **Due soon:** a plan item that is not `done` and not overdue is due soon when its due date is today or the next working day.
- **BR-15** **Carry-over is manual.** Nothing moves automatically. Moving an item:
  1. sets a new due date,
  2. moves it into the plan covering that date and horizon (creating that plan if missing),
  3. records the move (from-date, to-date, when) in the item's history.
- **BR-16** A plan item records `completed_on` when it becomes `done` and clears it if reopened. A plan item becomes `done` only through a log entry that finishes it (BR-45); its status can be set by hand to planned, in progress or blocked, which from `done` reopens it.

### 4.4 Entries

- **BR-17** An entry has a work date, a description, an area, one or more people, and any number of pull requests (BR-46), any number of plan items it fulfils, and any number of issues it relates to (one PR often carries several fixes).
- **BR-18** Entries are recorded on the **actual date the work was done**, including Saturday and Sunday.
- **BR-19** An entry's area, PR, plan item and issue must all belong to the entry's project.
- **BR-20** Linking an entry to a plan item or issue does **not** by itself change its status. Closing is an explicit tick on the link (BR-44, BR-45). (One plan item or issue may need several entries.)

### 4.5 Pull requests

- **BR-21** A PR is added by pasting its URL. The only accepted form is `https://github.com/{owner}/{repo}/pull/{number}`. Anything else is rejected with a clear message.
- **BR-22** `{owner}` must be in the configured allow-list of GitHub organisations.
- **BR-23** On add, the app fetches the PR's title and state (`open`, `closed`, `merged`) **once** and stores them. Reports never call GitHub.
- **BR-24** A "refresh" action re-fetches title and state on demand.
- **BR-25** A PR is stored once per project. Pasting the same URL again reuses the existing record.
- **BR-26** If GitHub is unreachable or the token lacks access, the PR is **not** created and the user sees why. No half-filled PR records.

### 4.6 Issues

- **BR-27** An issue has a short title, an optional short description (plain text, at most 2,000 characters), an optional external link, an optional area, one or more assignees, an assigned date, a deadline date, a priority (BR-37), and a status: `open`, `in_progress` or `resolved`.
- **BR-28** The deadline must be on or after the assigned date.
- **BR-29** When an issue becomes `resolved`, `resolved_on` is recorded: the work date of the log entry that fixed it (BR-44). Reopening clears it.
- **BR-30** An issue may reference the PR that resolved it: the first pull request of the log entry that fixed it.
- **BR-31** Deadline state of an issue, calculated, never stored:

  | Condition | State | Colour | Label example |
  |---|---|---|---|
  | Not resolved, overdue by the BR-13 rule applied to the deadline | `overdue` | Red | "3 days overdue" |
  | Not resolved, deadline today or next working day | `due_soon` | Yellow | "Due tomorrow" |
  | Not resolved, otherwise | `on_track` | Neutral | "Due in 6 days" |
  | Resolved on or before the deadline | `on_time` | Green | "Resolved on time" |
  | Resolved after the deadline | `late` | Red | "Resolved 2 days late" |

  Day counts in labels are **calendar days** between the two dates.

- **BR-37** An issue has a priority: `low`, `medium` (default), `high` or `urgent`. Priority is the user's judgement and is independent of the deadline state:
  - An unresolved `urgent` issue appears in the dashboard's *Urgent* section even when it is not overdue.
  - The Issues screen can filter by priority and sort newest first (most recently added to Worklog, by hand or by the sync; the default), by priority (urgent first, then by deadline) or by deadline.
  - Colours: `urgent` red, `high` yellow, `medium` and `low` neutral — always with the text label.
  - Reports show the priority of `high` and `urgent` issues next to the issue.

- **BR-38** An unresolved issue can be put on *today's* day plan — by dragging it onto Today's plan on the dashboard, or with a "Plan today" button (keyboard and touch). This creates a plan item due today, linked to the issue (BR-12), with the issue's title, area and assignees. An `open` issue becomes `in_progress`. An issue already on today's plan is not added twice. There is no day plan at the weekend (BR-08), so nothing is added then.

- **BR-39** A plan item becoming `done` (BR-45) resolves the issue it references (BR-12), if that issue is not already resolved; `resolved_on` is the item's `completed_on`. Reopening the plan item does not reopen the issue — reopening an issue is always done on the issue.

- **BR-40** An issue shows its history: when it was assigned, every plan item that references it (with status and due date), every log entry linked to it (with date, people and PR), and when and how it was resolved (on time or late, resolving PR). A resolved issue also shows a summary: resolved date and deadline state, days from assignment to resolution, the people who logged work on it, and the pull requests involved.
- BR-41 (retired — replaced by BR-44: issues are resolved per link, with a cause and fix, not all at once.)

- **BR-42** The first screen is an **overview across every active project**: each project's overdue count and today's progress; everything that needs attention (overdue plan items and issues, and urgent issues) from all projects, oldest first, each naming its project; what is due soon; and what was finished (plan items done, issues resolved) in the last 7 days.
- **BR-43** The People screen shows each active person's **workload** across active projects: open plan items, open issues, overdue and blocked work, work finished in the last 30 days, and the projects they have open work in. These are counts of recorded assignments, never presented as a measure of productivity.
- **BR-44** **A log entry closes issues.** An issue is resolved only by a log entry linked to it with **"This fixes it"** ticked — there is no resolving on the issue itself. Each issue linked to an entry can carry three short summaries — **Issue** (what was wrong), **Cause**, **Fix** — all optional, each at most 1,000 characters; the full story lives on the pull requests. "This fixes it" needs nothing else. The issue becomes `resolved` on the entry's work date, by the entry's first pull request (BR-29, BR-30). An issue linked without the tick is worked on and stays open (a fix may need a front-end and a back-end change). An issue already resolved keeps its resolution; unticking or deleting the entry never reopens it — reopening is done on the issue. Ticking an issue in the log form shows its description, priority and deadline. The issue's history and the reports show the cause and fix of the entry that closed it.
- **BR-45** **A log entry finishes plan items.** A plan item becomes `done` only through a log entry linked to it with **"This finishes it"** ticked, with the entry's work date as `completed_on` (BR-16); finishing an item made from an issue resolves that issue (BR-39). An item already done keeps its completion date.
- **BR-46** A log entry may link **several pull requests** (up to five; one link per line) — the same work often spans a front-end and a back-end PR. Reports list the entry under each of its PRs.
- **BR-47** A **week or month plan can be exported** as PDF or Markdown from the Plans screen, laid out like the reports. A week covers Monday to Sunday: a summary of item statuses, the week plan by area, then every other item day by day (weekend items from the month plan included). A month: a summary, the month plan by area, then each week — its week plan first, then its day items. Each item shows its status, area and assignees. An empty period says "Nothing planned for this period."
- **BR-48** A plan item may have a **description** (optional, plain text, at most 2,000 characters, line breaks kept): what the item means or what done looks like. It shows under the title in plan lists (shortened), in full on the item's page, and in plan exports. Planning an issue for today (BR-38) copies the issue's description.
- **BR-49** A day plan also shows the items of the week and month plans **due that day**, and a week plan the month plan's items due that week, each under "Also due from the week/month plan". They stay in their own plan; this only shows them. The same goes for the dashboard's "Today's plan" and its done count, the daily and weekly reports' plan vs. actual, and the weekly plan export's "By day".
- **BR-50** **Fixing an issue finishes its plan items.** When a log entry fixes an issue (BR-44), every unfinished plan item that references that issue (BR-12, e.g. made with "Plan today", BR-38) becomes `done` too, with the entry's work date as `completed_on`. The reverse is BR-39.

### 4.7 Releases and notes

- **BR-32** A release has a version (unique within the project), a status (`planned` or `released`), a target date, a released date (required when `released`), notes in Markdown and zero or more linked PRs.
- **BR-33** Notes are Markdown written in the app. Raw HTML in Markdown is **not** rendered — it shows as text.
- **BR-34** External links (on notes and issues) must be `https://` or `http://` URLs. Links open in a new tab without passing the referrer.
- **BR-35** A note may be attached to a release or a PR.

### 4.9 GitHub holds the work (agreed 2026-12-21)

Every task is a GitHub issue on a GitHub Project, every issue is finished by a pull request, and the merged pull request closes it. Worklog copies that work and adds only summaries, quick logs and reports. Details in [`07-github-sync.md`](07-github-sync.md).

- **BR-51** A project can **follow one GitHub Project**: its organisation (from the allowed list, BR-22), its number, and the first day to copy work from. Leaving all three empty stops following it. Worklog reads GitHub and never writes to it.
- **BR-52** A person can carry a **GitHub login**, unique across people. GitHub work is credited to the person with that login; a login nobody has yet creates a person named by the login, who can be renamed.
- **BR-53** GitHub issues are copied into the project's **issues** (title, the first paragraph of the body as the description, link, area, priority, assignees, start and deadline), and their **Week** or **Target date** puts them on the week or day plan. Copied issues, plan items and log entries are **read-only** here: they change on GitHub, and the next sync brings the change. A quick log may mention them but cannot close them. An issue written here that links to the GitHub issue is taken over, not copied twice. An issue already planned here by hand gets no second plan item. A plan item for an issue that has closed is done on the day it closed.
- **BR-54** An open GitHub issue is copied once it has an **assignee** and a **Target date or Week** (deadline: the Target date, else the Friday of the Week). Until then the project's Issues page (under **Not scheduled yet**) and its settings list it as waiting, with what it lacks. On the Issues page **the owner** can set a waiting issue's assignee, Target date and Priority: Worklog assigns it on GitHub, sets the fields on its GitHub Project item, then syncs the project so the issue is copied at once (the token needs Issues and Projects: read and write). Members see the list only. Priority is the Priority field, medium when unset.
- **BR-55** A pull request merged on or after the first day becomes a **log entry** on its merge day (app time zone) by its author, with its pull request, that fixes the issues it names (`Fixes #12`, `Closes owner/repo#3`, or linked on GitHub) with the **Issue / Cause / Fix** lines of its description. A pull request naming no issue is logged as its own work. Merges between long-lived branches (`dev` → `main`) and release-please pull requests are releases, not work. An issue closed on GitHub without a merged pull request is closed here by a log entry on the day it closed; if a merged pull request that fixes it shows up on a later sync, its entry replaces that one, so the issue is closed once and credited to the pull request.
- **BR-56** The sync runs **every 10 minutes** and on **Sync now** in the project's settings. Each run is recorded with what it added and what waits; a failed run keeps its reason and changes nothing.
- **BR-57** A project that **no longer follows** a GitHub Project can **drop the rows it copied** (its log entries, plan items, issues and pull requests), so another project can follow that GitHub Project and copy them instead. This is refused while the project still follows GitHub, and refused when the project holds anything written here.
- **BR-58** Copied issues keep their GitHub **issue type** as their **kind**: bug, feature or task (other types: none). A log entry for a pull request that names no issue takes its kind from the pull request title: `feat` is a feature, `fix` or `perf` a bug, anything else a task. Reports count what was done by kind.
- **BR-59** A **release published on GitHub** in one of the project's repositories, on or after the first day, is copied as a **released** release named by its repository and tag (`nestly_server v2.1.0`), on the day it was published, with its notes and the pull requests they list. Copied releases are read-only here.
- **BR-60** A copied pull request's **Issue**, **Cause** and **Fix** come from its `Issue:`, `Cause:` and `Fix:` lines. Without them, what it changed is the Fix, joined by "; ": the bold lead of each list item or paragraph; without any, the items of its first list, each by the words before its colon or its first sentence; without a list, its first paragraph of prose. Sections about checks, tests, devices or review are left out, and so are sentences that only name issues ("Closes #12."). A pull request that fixes no issue also gets an Issue: its first paragraph, or its title when that paragraph is already the Fix. The notes of a pull request that fixes one issue go on that issue; one that fixes several keeps them once, in its entry's text, and its issues are listed without notes, so the same notes are not repeated per issue. Entries copied before a pull request had notes are filled in once by a later sync; notes already there are never replaced.
- **BR-61** A repository renamed on GitHub keeps its work here. Each sync looks up, on GitHub, the repositories that notd's pull requests, issue links and releases name, or that a pull request's "Fixes owner/repo#12" names, when they are not on the GitHub Project. Where GitHub answers with a new name, those rows take it before anything is matched, and the pull request's references are read under it. A pull request already here under the new name keeps that row, and the old row's links move to it. Issue links match whatever their case.
- **BR-62** The owner (`ALLOWED_GITHUB_USER_ID`) invites members by GitHub login, picked from the members of the allowed organisations (avatar, name and login, marked when already invited) or looked up first by login to see who it is; the invite keeps the account's numeric id, read from GitHub, so a later change of login keeps access. Members sign in with GitHub like the owner and can do everything except: project settings (details, areas, the GitHub link, Sync now), creating or archiving projects, adding, renaming or archiving people (they see the People page and workload), and the Members page. Removing a member signs them out everywhere; the work they logged stays.
- **BR-63** Anyone signed in can report an issue on a project that follows a GitHub Project: a repository from that GitHub Project, a title, and optionally a **type** (Bug, Feature or Task: BR-58), a description, up to 10 images (JPEG, PNG, WebP or GIF, up to 10 MB each) and up to 3 videos (MP4, MOV or WebM, up to 100 MB each). The description is Markdown, as on GitHub: the form has buttons for bold, italic, bulleted and numbered lists, a checklist, a link and code, continues a list on Enter, and has a Preview. Each file goes from the browser straight to a private R2 bucket as soon as it is chosen; each image is then linked in the description where the cursor was (a link, not an inline picture: GitHub cannot load sign-in-only files). The server checks each stored file's type and size, and that no file is attached twice or already belongs to another report, before anything is opened. The issue is opened on GitHub with Worklog's token, its text ends with who reported it, its files are linked as Worklog addresses that open only for signed-in users (files the description already links are not listed again), and it is added to the GitHub Project (if that step fails, the issue stays open and the message says so). The form previews each file, checks its type, size and the count before uploading, shows each upload's progress, and lets a failed upload be retried or removed (removing an image takes its link out of the description); the report waits until every file has uploaded. **Only the owner** can also set an **assignee** (a person with a GitHub login), a **Target date** and a **Priority**; the server refuses them from members, whose reports wait under Not scheduled yet for the owner to triage on GitHub. The assignee is set on the issue (GitHub drops one without access to the repository), the Target date and Priority on its GitHub Project item; the message says if any did not take. The sync copies it here once it has an assignee and a date (BR-54). Issues are not written here by hand: they come from GitHub.
- **BR-64** Work that needs more than one repository (for example the server and an app) is opened as **linked parts**: one GitHub issue per repository, each with its own assignee. When reporting (BR-63), anyone can tick other repositories of the GitHub Project under **Also open in**; only the owner picks an assignee for each, and the server refuses one from members. On *Not scheduled yet* (BR-54) the owner can pick one other repository and an assignee there. Each part copies the issue's title, text and type, ends with "Part of the same work as" the first issue, is added to the GitHub Project with the same Target date and Priority, and the first issue gets a comment listing the parts. The owner can also **move** a waiting issue to another repository of the GitHub Project (GitHub's issue transfer: same organisation, comments and assignees kept, the old address redirects). If the moved issue is no longer on the GitHub Project, Worklog adds it back, and it sets the type again if GitHub dropped it. The message says which steps did not take.

### 4.8 Deletion

- **BR-36** Entries, plan items, issues, releases and notes can be deleted after confirmation. Deleting a PR is only allowed when nothing references it.

## 5. Status colours

Colours are semantic and identical in the UI and in PDF exports. Colour is never the only signal — every coloured element also carries a text label (accessibility, and black-and-white printing).

| Token | Colour | Used for |
|---|---|---|
| `success` | Green | Done, merged, released, resolved on time |
| `warning` | Yellow | In progress, due soon |
| `danger` | Red | Overdue, blocked, resolved late, closed-unmerged PR |
| `neutral` | Grey | Planned, open, on track, not started |

## 6. Screens

| Screen | Contents |
|---|---|
| **Sign in** | One "Sign in with GitHub" button. |
| **Overview** (project switcher) | All active projects, each with a red count of overdue items + issues if any; needs attention, due soon and recently done across projects (BR-42). |
| **Project dashboard** | Urgent (overdue plan items and issues, oldest first) · Due soon · Today's plan (issues can be dragged onto it, BR-38) · Open issues by deadline · Recent entries. |
| **Plans** | Day / week / month view; create items; change status; move (carry-over) with history visible. |
| **Log** | A list of entries by date, newest first, beside the selected entry in full (its What / Why / Change notes, pull requests, the issues it closes and plan items it finishes). The selection is in the URL, so it can be shared. Search across descriptions, notes, issue titles and PR titles; filter by area, person, PR. New work is logged from the quick log. Labels say What / Why / Change because work may be a fix or a new feature. |
| **Quick log** | Reachable from every project page. A wide two-column form. Left: description, then issues — ticking one shows its context and its Issue / Cause / Fix and "This fixes it" (BR-44). Right: date (default today), area, PR links one per line (BR-46), people, plan items with "This finishes it" (BR-45). Submits with keyboard only. |
| **Issues** | Issue page with its history (BR-40). Table with priority, assignees, deadline state, link out; filter and sort by priority; reopen (resolving is done from the log, BR-44). |
| **Releases** | List and detail with linked PRs and notes. |
| **Notes** | List, editor, rendered view. |
| **Reports** | Choose type and period → preview → export PDF / Markdown. Report note editable here. |
| **Settings (per project)** | Name, description, areas (add, rename, reorder, archive), archive project. |
| **People** | Workload per person across projects (BR-43); add, rename, archive. |

## 7. Reports

A report answers four questions about one period: what was finished, what is moving, what is stuck, and what is late. Each thing appears once, in plain lines, by area. The full story of each piece of work stays in the Log.

### 7.1 Common rules
- **R-01** Each report covers exactly one project and one period.
- **R-02** The preview, the PDF and the Markdown are produced from **the same report model**. They must never differ in content.
- **R-03** Header: project name · report type · period (e.g. "Week of 9–13 Nov 2026") · "Prepared by {author name}" · generated date.
- **R-04** The optional **report note** appears directly under the header.
- **R-05** Inside **Done**, areas appear in the project's area order; things with no area go in a final "General" group.
- **R-06** **Done** lists each thing finished in the period once: plan items finished, issues resolved, and logged work linked to neither. A plan item that worked on an issue resolved in the period is shown once, as that issue. Each line says what was done (the issue's fix, or the finishing log entry's text), its date (weekly and monthly), its pull requests, its status and its people.
- **R-07** Pull requests are named with their repository (`nestly_server#157`), on the work they carried. Reports do not list pull requests as their own lines.
- **R-08** Sections with no content are omitted, never shown empty. A report with no content at all still exports, with "No work recorded for this period."
- **R-09** People are shown by name on each line; **Per person** counts, for each person, what they finished, have in progress, are blocked on and are late with.
- **R-10** Status colours follow section 5 and always include the text label. A line carries one status: Done, Fixed (green, or red with how late), or how overdue. Priority (High, Urgent) has its own column.
- **R-11** Sections, in order: **Summary** · **Done** · (monthly: **Week by week**) · **In progress** · **Blocked** · **Overdue** · **Releases** · **Per person**. Each unfinished thing appears in one of the three: Blocked if blocked, else Overdue if late, else In progress. A plan item stands for the issue it works on.
- **R-12** Daily and weekly reports name the five most overdue things and give the total in the section title; the monthly report names them all.
- **R-13** **Summary** shows the key numbers: Done, In progress, Blocked, Overdue, PRs merged, and Releases when there were any.

### 7.2 Daily report
The common sections for one day. Done has no date column.

### 7.3 Weekly report
The common sections for Monday–Friday. Saturday and Sunday work is included when it was logged (BR-18).

### 7.4 Monthly report
The common sections for the calendar month, plus **Week by week**: for each week of the month up to today, how many things were done, how many pull requests merged, and who did them.

### 7.5 Export formats
- **Markdown:** CommonMark. Colours appear as text labels only, e.g. `**[Merged]**`.
- **PDF:** A4 portrait, plain typography, status labels as coloured tags. Page numbers in the footer. File name: `{project-slug}_{type}_{period-start}.pdf`.

## 8. Non-functional requirements

| ID | Requirement |
|---|---|
| **NF-01** | Dashboard server response < 300 ms at p95 with 10,000 entries in the project (Neon in the same region as the Netlify functions). |
| **NF-02** | Any report model builds in a **fixed number of queries** (no per-row queries), < 500 ms for a month with 2,000 entries. |
| **NF-03** | PDF export of a monthly report < 2 s. |
| **NF-04** | Pages are server-rendered; client JavaScript only where interaction needs it. |
| **NF-05** | Only the configured GitHub user can sign in. Every page, server action and route handler checks the session itself. |
| **NF-06** | No secret (GitHub token, OAuth secret, database URL) ever reaches the browser bundle. |
| **NF-07** | WCAG 2.2 AA for all screens. Keyboard-only use must work everywhere. |
| **NF-08** | Latest two versions of Chrome, Firefox, Safari and Edge. Usable on a phone for reading and quick logging. |

## 9. Possible later additions (not part of this build)
- Public holidays calendar.
- Bulk move of overdue items.
- Saving export snapshots.
- Upgrade to TypeScript 7 once the lint toolchain supports it.
