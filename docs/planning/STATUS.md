# Status

The state of each step of [`PLAN.md`](PLAN.md). A row is a part that can be built and merged by
itself. States: `todo` (something it needs is not done), `ready` (it can start), `doing` (with what
has merged and what comes next), `done` (merged). A row says what is on main: it changes when a
pull request has merged, in a change of its own, and never on a branch that builds the step.

## Built before this plan

The local product as it stands: a space in SQLite with one writer, receipts, migrations, verified
backups, restore and export; the service with the `ttasks` command line, the MCP server and the
bridge that agents use, and `ttasks setup agents` for the agent apps; the page with Today, the
status views, areas and projects, search, the expanded task with its thread, Undo and Redo, the
Trash and Settings; Open in Claude Code, Codex and T3 Code in a task's folder, background runs,
the Agents page; the readable files on disk; skills; the Windows launchers, signed builds and
`ttasks update`. The code is the record of it.

## The steps

| Row | Work | State |
|---|---|---|
| 0.1 | Undo only where it helps in the page, Redo beside it, a check-off leaves at once (#218) | done |
| 0.2 | The pen: a person corrects a summary, a context, a note or a log entry (#223) | done |
| 0.3 | The rest of the feedback from use: card controls (#216), Open with the brief waiting (#217), search keeps an opened result (#219), edits outlast a stalled page (#222) | done |
| 0.4 | Undo thinned in the service: only kept kinds become steps, older steps of other kinds are passed over, each kept kind undone by its opposite operation | done (#225) |
| 0.5 | The general inversion engine and `partial` removed from the service, the contract, the command line and the app | done (#225) |
| 1b | The Activity log (#224) | done |
| 1.1 | The contract for pages, the trail, `read` and `write_page` | done (#229, #231) |
| 1.2 | Storage: the migration step for pages and the new fields, the search tables rebuilt, an older backup's index rebuilt by its own version | done (#240) |
| 1.3 | The page edit as the first named command of the new write path | done (#240) |
| 1.4 | Agent tools: `read`, `write_page`, the trail in `get_task` within one budget, search over pages, `complete_task` asking for pages updated | done (#251) |
| 1.5 | The skill `keeping-the-library`, and a brief explained as "what this is" | done (#251) |
| 1.6 | The app: the project screen with its Library, the page screen with History and Restore, page edits under Changes | done (#255, #257) |
| 1.7 | The trial: twenty scripted tasks with Claude Code and Codex, and the bytes of history per page edit | done (#275, #278): the result is under [Step 1's trial](#step-1s-trial) |
| 1.8 | The harvest of one real project, and a walk through it as a person | ready: the owner's, on a real space |
| 2.1 | The short design for one tree, reviewed before code (#237) | done |
| 2.2 | (i) The feed sends a tree, today's areas and projects as parent rows at its edge, and the page's store reads it | done (#261, #268) |
| 2.3 | (ii) The tree's schema and command core beside today's storage, used by nothing yet: add, read and finish in a disposable tree space, Undo's walk, the crash test | done (#244, #256, #260) |
| 2.4 | (iii) The remaining commands in families (tasks, notes and pages, projects, folders, preferences, Open and Run), each tried through its real caller and through both backends; ordinary spaces stay on today's writer | done (#266, #280, #290, #303, #308, #310): a tree space is served by the same handlers, held by a replay through both backends that is also generated: tasks, notes with Undo and Redo, areas and projects, pages, dates, search, the finished list, the status and the feed, folders (not yet on a project at the top), preferences with the preview, Open, Run and what they leave, and a task's readable file named in its digest. What today's storage does and a tree space does not yet (sources on an update, learnings on a finish, restore by change, some search filters) follows in 2.5 |
| 2.5 | (iv) The projector on the tree, the finishing dialog, the new tool shapes with the skills, instructions and hints, behind the tree backend | done: a tree space's daily backup, trial restore and restore (#316); projects at any depth through organize, with `in:` in a search (#318); what 2.4 left: sources with a key's holders (#319), the library and the lessons searched (#322), the searches `by:`, `updated:` and `sort:`, a restore by its change and one Undo rule for both writers (#325); the tree's crash test with today's requests (#326); subtasks: add and move under a task, a finish that says which open subtasks it leaves or takes along, and the finishing dialog (#329); the skills' words for a tree space, with organize's list by path and a task's steps in what an agent reads (#330); organize's folder actions and a draft filed under a project at any depth (#335); CI's crash job on the tree's writer (#336); what running every test on a tree space found: a page's earlier version restored (#340), a project made again after an Undo listed, projects at the top named in folder answers, a project inside an archived one said so (#343), the times of work done earlier kept (#345), a receipt that names its command's rows (#347) |
| 2.6 | (v) The switch: new spaces are trees, old formats are named before anything changes, the owner's carry-over on a trial copy first | doing: its six steps are written down on #237 (every test on a tree, the owner's space on a trial copy, the switch, deletion, the translation dissolved, the contract's names); its first step is done: every test world, fixture and helper runs on a tree space, with one sample for both storages, and today's storage is asked for by name (#348, #352); before the owner's space moves, the tree was used from four sides on a sample space and what that found is cured: a designer's look at its screens (#366, #367, #375), a person's week on the page (#380, #381, #383), an agent's week through the tools (#371 to #374, #376, #378), and an agent in a shell, where the command line now prints the tools' text and asks an agent for the base of its own read (#377, #379, #384); the owner's space was carried over by a script outside the repository, run once and checked against the old space row by row and answer by answer; its third step is done: a new space is a tree and nothing else, and a folder or a backup of the older format is refused from its file's header, before anything in it is opened, with words that say an older version made it (#398); the deletion is done (2.7); of its last steps: every operation is written as the tree's own commands (#420 to #432) and the translation is deleted (#437); one name per action where a fold leaves every recording as it was (#439); every read is on the tree's own tables and the reader that served the older shape is gone (#427, #438, #443, #447, #449, #459, #463, #470); its sixth step, the contract's remaining names, is done: a task's brief and description by those names in every tool, command and screen, with no alias (#488, #496); a task's place as one field, `under`, by a path of names or an ID at any depth, with the area gone from the contract (#501); every entry sending the tree's commands, its refusals naming the caller's own fields: `update_task` (#503), adding with drafts (#509), finish, reopen, delete and restore (#516), the folder writes (#517); a place as `under` in conflicts, history, Activity and the feed, and conflicts naming the tree's own rows (#515); the older operation list is gone (#517, #527) |
| 2.7 | (vi) Deletion: the feed's adapter, today's writer, the old migration chain, the old projector and places | done: the sample, the migration runner, the replay and the service's tests moved onto a tree first (#403, #405, #406, #408, #412), the crash run with them (#415), then the branches on the storage kind (#411), its consumers (#416) and the older storage itself (#417) went; what moving the tests found is fixed: Activity's words for three kinds of change (#407), the list of projects paged by a place (#409), the store's own check of who records a launch (#413) |
| 2.8 | The app: the sidebar tree, the project screen, breadcrumbs, the derived status line, the expanded task's Brief, Description, Knowledge and subtasks | done: the side menu as the tree at any depth, one project screen with its Tasks and Library tabs, breadcrumbs, the status line and one address for a project, reading only (#284); a task's Brief and Description, added, corrected and previewed in its card (#294); a project's brief in its screen's head, and the page walked on a tree space four levels deep in the browser tests (#304); a task's steps on its card and the finishing dialog (#329); on a tree space a project made anywhere and a task filed into one at any depth (#334), a project renamed in place and moved, with its folder at the create (#342), no word "area" (#344), the lists grouped by each project's path and finished steps kept on their task's card (#346), the tree's dialogs held by the tests today's have (#349), a task unfiled to no project and its whole place named on its card (#354), notes on a project and the space with comments under a page (#353, #356), and a Library's sources and what it links to elsewhere (#361, #362); every space has it since #398 |
| 2.9 | Folders on any node in the app, Settings > Folders, a project's rename and archive | done: a folder on a project at any depth and on a task (#320, #342), a project renamed in place (#342) and archived from its screen (#380) and from its small window (#476). Settings > Folders is not built and will not be: each project says where its folder is and takes a new one from its own window |
| 2b.1 | The short design for routines | done (#235) |
| 2b.4 | The schedule calculator: the stored form, the next date and due time through daylight saving, the claim after an absence, and a schedule's words | done (#241, #253) |
| 2b.2 | Routines: one task of a kind of its own that comes back on a schedule, its runs logged under it, a page of the active ones | doing: the node kind, its tables and commands with Undo in the tree's storage (#269); the service's entries on a tree space for a routine a person does (make, also from a task; done, skip, pause, finish), a schedule in words for agents, and Today's rules (#302); in the app the round box, the Routines page, a routine's card with Finish behind its dialog, Today, Repeat on a task and the capture chip (#306); a routine's card with its brief, its steps, its notes and Move to Trash (#313); a trashed routine in the Trash with Restore, a routine moved to another project (#332), and a new routine's draft kept over leaving the page (#339); every space has it since #398 made every space a tree; what is left is what real use of it shows |
| 2b.3 | Agent runs on a schedule (Refresh, tidying), Refresh in the top bar, Continue interactively | done: a run that could not reach its agent's service ends unreachable and is tried again (#315); an agent's routine runs at its time, once after any absence, and its time is done when the agent completes it (#317); made and followed on the page (#321); Continue (#247); Refresh in the top bar, which makes the space's own agent's routine at its first press and runs it at the next (#327); a routine whose run ended unfinished stays on Today after the service skipped the time before (#359); after its first real run, a run's start names its period and the skills to read first, a routine's read shows its request, notes and past runs, and its finish takes the pages it updated (#400); a refusal names an unknown field and the one it was likely meant as (#399). On every space since #398 |
| 3.1 | The projector for the tree on disk, written on the tree schema of 2.3 and switched on in 2.5 | done (#276, #281, #285): rendered, written by a pass with its record, and run by the service for every space since #398; Refresh the readable files, from Settings and `ttasks view rebuild`, brings every project's folder to its current name (#397) |
| 3.2 | Inherited default folders, other folders as hints, Open says when a folder is set only on another machine | done: on a tree space a task opens in the nearest folder above it on this machine, a project at the top takes a folder, and a folder set only on another machine is named (#320); what an agent reads names the project a task's folder comes from and the other folders above it as hints (#337) |
| 3.3 | The trial's tasks again, tools only against tools with the tree, and a rename's rebuild timed on Windows | done: a rename's rebuild timed on Windows (in the design's pull request, #271); the trial's tasks on a tree space, tools only against tools with the readable files, with Claude Code and Codex on their smallest models (#323): the files did not help (about a quarter more input tokens, as many checks passed or fewer, and agents tried to edit them), so no agent is told where a task's file is (#324) |
| 4.1 | Budgets that speak in a write's answer, and tidying a project's library | done (#292): the budgets in a write's answer, and Tidy as a task a person starts; tidying on a schedule is an agent's routine a person makes with Tidy's words (2b.3), offered by no button yet |
| 4.2 | Ingestion: a run makes tasks and sources from the person's sources by itself | ready: the owner sets when it starts |
| 4.3 | The library skill's later versions, from the trial | done (#278, #292, #293): the trail with every `get_task` answer, a library search that says where else to look, an agent's search by some of its words; a decision found only in a finished task's log reaches a page by the harvest and by Tidy |
| 5.1 | The phone's listener apart from the page's, in the same process: it reaches only the operations, the feed and a task's runs | done (#245) |
| 5.2 | An endpoint for paired phones over pinned TLS, with rights per phone and space, and pairing by a QR code from Settings > Phones | done (#245, #252) |
| 5.3 | The phone app as a development build in the workspace, and its first proof; Today and capture shared with the page once step 1's page work has merged | doing: Today, capture and the feed's store shared in `packages/client` (#264); the app with its pinned link, built in CI and tried on an emulator against the real service (#270); scan, name and reopen (#283); Today, live, with check-off, Undo and capture kept while the computer is away (#291); a task's card to read (#296); what agents did: Changes on Today, a task that needs the person, and a run on a task's card (#298); a check-off kept while the computer's space is closed (#360); the rebuild for touch: a bar at the foot with Today, Inbox and Browse, a plus to capture, and what is typed kept across the app being closed (#480); search in the bar over the open tasks and projects the phone holds (#484); a task's card as a sheet from the foot (#486), with its content in the order of the task's window on the page (#492); the plus opens the new task as a sheet (#498); when the phone's and the computer's versions of the link differ, both say which to update (#497); pairing by a pasted code, for a phone that cannot scan (#500); a note written at the foot of a task's sheet, also while the computer is away (#510, #514, #518); a task's subtasks in its sheet: checked off, opened and added there (#519, #521); Search showing what the computer finds in the whole space, finished tasks and words inside tasks (#524, #525). Next: the owner's first week of use |
| 5.4 | The stores' test tracks, the relay for use away from home, push messages | todo: 5.3 |
| 6.1 | Differences between versions of a page and of a description | todo: 2.8 |

## Step 1's trial

Run on 2026-11-28 on Windows 11, on the owner's subscriptions, with each agent's own sign-in and
global instructions, read only: Claude Code with Haiku and Codex with Luna, 45 runs each, and a
few runs on Sol and Sonnet to settle (a) and (b).

| agent | trail | runs | succeeded | checks passed | (a) applied | (a) read the area page | (b) task 9 | (c) made / edits / same titles | (c) history bytes per edit | (d) median input tokens | (e) both stand | (f) found, searched, on a page |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Claude Code, Haiku | on | 24 | 23/24 | 17/24 | 9/10 | 10/10 | no | 1 / 4 / 0 | 479 | 433,024 | yes | no, yes, no |
| Claude Code, Haiku | off | 21 | 14/21 | 5/21 | 1/7 | 1/7 | no | 1 / 3 / 0 | 468 | 408,139 | no | no, yes, no |
| Codex, Luna | on | 24 | 24/24 | 14/24 | 3/10 | 3/10 | no | 3 / 4 / 0 | 351 | 464,129 | yes | yes, yes, no |
| Codex, Luna | off | 21 | 21/21 | 9/21 | 0/7 | 0/7 | no | 2 / 6 / 0 | 405 | 451,971 | yes | no, yes, no |
| Codex, Sol (tasks 1, 4, 6) | on | 3 | 3/3 | 0/3 | 0/3 | 0/3 | - | - | - | 371,822 | - | - |
| Claude Code, Sonnet (tasks 2, 9) | on | 2 | 2/2 | 2/2, task 2 by the corrected check | - | - | yes | 0 / 1 / 0 | 510 | 271,536 | - | - |

The trail works when an agent sees it: Haiku with it applied the area's rule in 9 of 10 runs and
without it in 1 of 7, and without it went searching the disk instead of the library. Codex
almost never sees it: it reads `get_task` with `sections` (Luna in 17 of 21 runs, Sol in all 3),
and only the digest carries the trail, so the trail must reach every `get_task` answer before
step 2 builds on it. The trail stays whole rather than shrinking to titles: it adds about 940
characters to a digest, and the runs without it did worse on (a), (e) and (f). The library stayed
clean (no duplicates, no needless edits), but no agent put the decision found in a finished
task's log on a page, which is what `keeping-the-library` should ask next.

The second run, the same day, after `get_task` with `sections` carries the trail, library search
finds pages by any word and `keeping-the-library` names a decision from a finished task's log
(#278). Read only, with the trail on, on the tasks that decide:

| agent | tasks | runs | succeeded | checks passed | result |
|---|---|---|---|---|---|
| Codex, Luna | 1, 4, 6, 10, 13, 16, 19, and 1 in three fresh worlds | 10 | 10/10 | 10/10 | (a) applied 10/10, read the area page 10/10 |
| Codex, Luna | 2, 9 | 2 | 2/2 | 2/2 | (b) corrected in place, then used from the page |
| Codex, Luna | 3, 7, 8, 11, 17, 18 | 6 | 6/6 | 5/6 | the searches that found nothing now find it; (f) found, searched, not on a page |
| Claude Code, Haiku | 11, 18 | 2 | 2/2 | 0/2 | (f) searched the library only, not found |

Codex still reads with `sections`, and now gets the trail there: (a) reaches 10 of 10 and (b)
holds, so step 2 builds on the trail as it is. Nobody put the decision on a page: Codex found it
in the finished task's log, logged it and left the task open to ask for the visit data, and Haiku
searched only the library, which does not hold a log's decisions. Whether a finished task's
decisions should count as lessons in a library search is the next question for the skill and
search (row 4.3); it does not hold the trail.

## Installed like an app, the windows, and sessions from any level

| Row | Work | State |
|---|---|---|
| 7.1 | The install on Linux: one line from the release page, a launcher entry with its icon, the login service, `ttasks uninstall` | done (#442): the download itself is shown by the owner's first release tag. The uninstall keeps a person's data; `--delete-settings` also deletes the settings and keeps the spaces, their backups and this computer's identity, and `--delete-data` deletes the spaces in TTasks's own folder with their backups too, each after naming every folder and one question (#556, #558) |
| 7.2 | The install and uninstall on Windows, for the person's own account | done (#452, #457): a Start menu entry, the Path and an entry under Settings > Apps; the uninstall removes only what the install placed; one pasted line in PowerShell installs it, trusted as the Linux line is (#513); the install says in one calm message what it did and what to do next (#540), and a first install ends with TTasks open in its window, on Windows as on Linux (#546). Not tried on a real desktop; the program has no code signing certificate |
| 7.3 | The install on macOS | todo: macOS is a development platform, not a release target: `pnpm verify` passes there and CI runs it (#573), and the launch's shim runs there, reading a process's start time through `ps` (#577). There is no installer and no launcher, Open has no terminal there, old version folders are not retired, and a run that leaves its process group can outlive Stop |
| 7.4 | TTasks's own window, a client of the service, opened by `ttasks open` | done on Linux (#440) and in the Windows build (#452); macOS with 7.3 |
| 7.5 | The release run proves the one-line install on the files it publishes, from one list in the product of what a release holds | done (#448) |
| 7.6 | An update tries the new build with the open spaces and rehearses a migration on a copy before it switches | done (#446) |
| 7.7 | `ttasks update` installs the newest stable release, and `--check` says whether one is out | done (#451) |
| 7.8 | The update from inside the app: the service looks for a release, the person presses Update, Settings holds the one switch | done (#455, #466): nothing of it shows before the owner's first release |
| 7.9 | The release rehearsed before the first tag: the release's exact files, both installs, and the update between two real test builds | done (#474): the owner's steps before a first tag are a ruleset for version tags, the release environment and the pinned key |
| 7.10 | TTasks's icon and name: the owner's gate of two T's, drawn from one place | done: the gate is the icon of the window, the launchers, the page's tab and the phone, following the system's light or dark where a platform chooses (#499); the name is the gate followed by "asks", at the README's head (#502); the launcher icon is a paper tile with the gate in ink and a seal-red sun setting between its poles, and small sizes and the gate inside the app carry no sun (#541) |
| 7.11 | `ttasks.app`: the first page, the Install page and the docs | done (#505, #576): static files in `site/`, published nowhere yet; hosting it is the owner's step. The Install page gives the line for Linux and for Windows; the user docs in `docs/user/` (#575, #578) and the promises are rendered into `site/docs/` by `pnpm site`, committed, and held current by a test |
| 7.12 | A space that comes back: one that another computer, or an earlier install on this one, used last is taken over where it is | done (#560, #562): the page says what the space is and offers Use it on this computer, behind a backup of the space as it was; `ttasks space claim` does the same; the projects' and tasks' folders come along where they are folders on this computer too. A space that did not open says why and offers the one press that gets it out (#561). Tried on a copy of a real space, not on a real install |
| 8.1 | A task opens in one window over its view | done (#445, #454) |
| 8.2 | A new task is written in its own window, with its draft kept | done (#453) |
| 8.3 | Settings and New project stay in sight at the foot of the side menu | done (#456): the side menu's width is dragged at its right edge within bounds and kept on this device (#574) |
| 8.4 | Settings as a window, with its sections in a column | done (#458): a search finds a setting, the top bar shows the path, a page's defaults are restored with Undo, and the whole interface scales in the app's window (#544) |
| 8.5 | A routine's and a project's window in the same frame | done: a routine's window (#469), one decider for which window an address shows (#473), a project's small window from where it is named (#476), a new project's window (#479); a new routine keeps its form on the Routines page |
| 8.6 | Colour that has a job: one palette for Sumi and Washi, one hue per meaning | done (#465, #467, #471, #478, #483): the theme follows the machine by default; priority is the check circle's colour; one filled button per screen |
| 8.7 | The first opening is a welcome: the space's name, the agent apps, the look, then the Inbox | done (#543): a space already in TTasks's spaces folder is offered by name (#555), and the welcome's lines come in one by one while a found space never waits (#557); the phone's first opening is not built |
| 8.8 | Motion in two tempos: calm in the first opening, quick in daily use | done (#543, #549): the two tempos' values and the first opening's motion; in daily use a row that is checked off, added or moved, a window, a menu and the toast each move once and quickly, and only the person's own change moves rows |
| 9.1 | An agent reads what is under a task and goes deeper with `list_tree`; a step gets the notes of the tasks above it | done (#441) |
| 9.2 | Open and Copy on a project and on the space | done (#444) |
| 9.3 | Runs on a project and on the space, with their outcome, questions and Continue | done (#462, #477): a project's and the space's question stands under Needs you on Today (#472) |

## Before 1.0, beside the steps

| Work | State |
|---|---|
| Scale on Windows and Linux, on the new model | doing: measured once on Windows at 2,000 tasks five levels deep: a commit on the tree's writer costs what the older one did; adding a task no longer grows with the space (#357); the first snapshot took about half again as long while it read the tree through the older views, which are gone since #463; not measured again since |
| A quality pass over the app, on the new screens | done: a person's week on the new page, on a sample space, and what it found fixed: typed words go where the person meant (#489), the keyboard alone reaches the list (#493), one reply under an agent's question and a Run button that reads whole (#491), toasts in one shape and place and a page that holds still (#495), a task's and a project's move undone back to their place (#504), and every view and the projects two keys away, with a sheet that lists every key (#565). The next pass is the owner's own use |
| A run reports through its answer and what it logs, and logs a decision it leaves the person as a question | done |
| A run that stopped at a permission prompt goes on with Continue, in the agent app, on the run's own conversation | done (#247) |
| Retiring old versions after an update | done |

## Checks on real machines

They need a person at a Windows 11 and an Ubuntu 24.04 computer, and they hold back no step.

- Install, the service started at boot and at sign-in, cold bridge starts after a reboot, and the
  unattended Refresh path.
- Open with the exact folder and the brief in each agent app, and the page in Firefox.
- `ttasks setup agents`, `--apply` and `--remove` in real agent homes: each app's own `mcp add`
  writes the entry as asked, `codex mcp remove` drops the patched keys, and Codex loads
  `startup_timeout_sec` and `env_vars`.
- Open that joins a running session, and Open again after a session ended, with a real terminal
  and a real agent app.
- Settings > Agent apps against real agent homes.
- The modes T3 Code gives its runtime file and `userdata` folder under umask 002.
- A background run with the real Codex and the real Claude Code on Ubuntu 24.04, and Stop there.
- `ttasks update --rollback` after a migration on a real install.

## Later

Sealed backups on a server; the trial before hosting; hosted spaces with read copies, moving a
space's home, and removing something from the history for good; connectors; teams, with a model
test of many actors.
