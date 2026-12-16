# What TTasks promises, and what it does not

What you can count on when you trust TTasks with your work, and where the protection stops. It
lists only what is built; each section ends with its limits.

## Your work is saved

- A change reported as saved survives a crash. Changes sent together are saved together, or not at
  all. A slow disk makes an answer slow, never wrong.
- An edit never silently overwrites a change to the same field that you had not seen: you are shown
  both values and choose.
- An agent's change to a task's fields, a page's whole text, or a project's name or folder is
  refused when you changed it after the agent read it, and the agent is shown what stands now. A
  command you type in your own terminal acts on what stands when you run it.
- A change resent after a lost reply is applied once (for an agent, within its session or
  connection). The page and the agent tools resend by themselves; at the command line, repeat the
  command with the `--request-id` the failed one named.
- Every change records what changed and who made it: you, an agent or a script. A change by an agent
  or a script is never recorded as yours.
- A task's or a page's reference, such as M-14, is never given to another, also after a delete, a
  restore or a claimed copy.
- Agents read your effort levels and never change them. Renaming, merging or removing a level moves
  its tasks in the same change, finished and trashed ones too. A list of levels that a newer version
  wrote is shown read-only and never written over.

**Limits**

- A command repeated without its request ID is a new change: a note added twice is there twice.
- A change resent after its agent ended, through a new connection after agent setup changed it, or
  through both the tools and the shell of an agent TTasks did not open, can be written twice. Chats
  of one app share request IDs: a change sent with an ID another chat used counts as already done
  when it is the same, and is refused when it differs.
- A file attached to a note or to a run's request, or a picture placed in a description or a page,
  is at most 25 MB. It stays in the space as long as the space does, also after its note is taken
  back or its text no longer names it: that frees no room.
- A file added to a note or a run's request that is never sent, or a picture added to a text that
  is never saved, is removed after a week. The box, or the note waiting above it, then names it and asks you to attach it again, and
  keeps your words. A file still uploading when the page reloads is asked for the same way.
- A text you write saves once the pictures it names are uploaded. A picture's reference copied from
  a text not yet saved into another text stays there as its name.
- A note waiting for its files is sent by the tab that holds them. After a reload, a waiting note
  whose files are all uploaded goes when you press **Send again**.
- A file is not kept when it would leave the disk less than 1 GB free, which the space's backups
  need.

## Undo, history and the Trash

- Undo takes back your last change to your work, one at a time, and Redo makes it again: a new task,
  routine, note, project or page, a note removed, anything you set on a task, checking off, the
  Trash, words, moves, archiving a project and bringing it back, a question dismissed, Repeat and
  Stop repeating, a routine's settings, a source added or moved, a link added or removed, and a
  folder set or cleared, with the folders that moved along. Undo of a folder touches nothing on disk.
  Settings are not on Undo, nor are the tasks a change of effort levels moves: Undo passes over
  them to the change before.
- Undo and Redo never write over a change made since, by anyone, you included: the newer change
  stays, you are told who made it, and that step leaves your history, so the next Undo reaches the
  one before.
- A task's history (`ttasks show <task> --section history`) names each Undo and Redo, and the change
  it took back or made again.
- Your undo history survives a restart and an upgrade of the data format, and is shared by your
  windows and the command line. In the page, Undo reaches only what that tab did since it opened,
  so it never takes back something you did not expect; `ttasks undo` reaches the rest.
- One Undo opens again a task finished with its open subtasks, and all of them.
- Wrapping up a task keeps its description, notes, activity and sources. Reopening keeps the earlier
  outcome and what was learned.
- Every version of a page and of a description is kept, and listed where you read it: on the page,
  in the task's window and in a Library. Bringing an earlier version back is a new change, which
  Undo takes back; where the words are only read (a read-only space, a task in the Trash or
  finished), a version is shown and not restored.
- Moving a task to the Trash deletes nothing, and nothing empties the Trash: Restore brings the task
  back as it was, with its subtasks and pages, in its project or the Inbox when its project is gone.
  A task someone changed since you looked is not moved, and a trashed task's window is read-only.
- Moving a task to the Trash does not stop its agent: a run goes on, with its Stop on the Agents
  page, and an agent in a terminal runs until you stop it.
- Agents can move tasks to the Trash and back. Their moves are not on your Undo: the Trash lists
  each under the agent's name, with Restore.

**Limits**

- Undo steps back through your own changes only.
- An outcome given to a task already finished has no Undo.
- A new project whose creation you undid is archived, not gone.
- A task's updates show its newest 200 changes; its history has every one.
- A brief's earlier lines are kept, and nothing lists them. A description brought back is listed
  as your change, without naming the version it came from.
- Changes compares whole words: a paragraph that moved shows as removed where it was and added
  where it went.

## Routines

- A routine is one task that comes back: checking it off logs that time and shows the next, and Undo
  takes it back. Missed times leave one to do, never a pile. Finishing it for good is its own
  action; the Trash and archiving pause it, and Restore brings it back still paused.
- An agent's routine runs at its time with the agent, the words, the model and the access you chose,
  and a time is done only when the agent says it did the work. A time missed while the computer was
  off runs once when it is back, and a run that could not start is tried again every 15 minutes.
  Only you make, change, pause or finish one.
- A routine made a task again keeps its reference, words and notes.
- Refresh runs only when you press it, until you put it on a schedule.

**Limits**

- A routine counts its days in the time zone it was made in.
- An agent's routine runs only while TTasks runs on this computer, so a missed time can run too late
  to be useful.
- A model the agent app no longer offers leaves the routine's runs on the app's default model, and
  its window says so. An app that cannot list its models is asked for the model as chosen.
- Refresh's agent is told only to read your mail, calendar and other sources, but it keeps the
  rights its account has there: TTasks cannot stop it sending or changing something.

## Sources and captured work

- Work added with a source that an open or recently finished task already has finds that task and
  keeps its fields: the same mail never makes a second task, also after its source moved to a
  project or the space.
- New work that names a source of its own is never folded into a task that holds a shared one, such
  as a ticket two tasks are about.
- Work an agent recreates from another tool keeps its dates, and recreating it again within 30 days
  (the space's setting) creates nothing.
- A source detached from a task no longer brings captures there, and Put back brings it back. A
  restored task never takes a source back from the task that took it meanwhile.
- Removing a link to a page or a source deletes nothing. Agents take a source off where it is held,
  never remove it.

**Limits**

- A source removed from a project or the space is not kept in the Trash; Undo brings it back.

## Backups, exports, restore and upgrades

- While a space is open for changes it is backed up once a day, consistently while people and agents
  work. Seven daily and four weekly backups are kept; those you make, and the one before an upgrade,
  stay until you remove them.
- Backups sit beside the TTasks home or in a backups folder you choose, never in the home, so
  removing the home leaves them. A new backups folder is used only after a backup into it passed
  its trial restore; a refused change says what it left there.
- A backup called verified has passed a trial restore, as has every backup you make, with
  **Back up now** or `ttasks space backup`. When the daily backup fails or the newest does not
  restore, `ttasks doctor` and the space switcher say so until one succeeds.
- Clean-up never removes the newest backup, nor the newest one that restores, and one copy's backups
  never decide which of another copy's are kept: when two computers back up the same space into one
  folder, it keeps the seven daily and four weekly backups of each computer's copy. It runs in
  whichever folder a space's backups go to: a program that copies that folder elsewhere copies its
  removals too.
- A backups folder that is not there, such as one on a drive that is not connected, is said as
  missing: nothing goes elsewhere, nothing is cleaned up, and an upgrade waits for it. TTasks never
  makes a backups folder you chose, only a space's folder in it.
- Making a backup or an export never overwrites an existing file.
- A restore checks the backup first and never leaves a space half restored. Restoring over a space
  keeps what was there before, and takes only a backup of that space.
- `ttasks space restore latest` looks in TTasks's own backups folder, the one you chose and the
  space's own, and names the folder it restored from and any it could not look in. When they hold
  none of this copy's, it takes another copy's newest and says which, so name a backup to choose it
  yourself. When the disk is full or fails, it says so and restores no older one in its place.
- `ttasks space rescue` writes every readable row saved before it began, also while the space is in
  use, and copies each readable attached file beside them.
- A space whose database file is damaged says so wherever you look, takes no more changes, and keeps
  its backups. Restore, or `ttasks space restore latest --in-place`, brings it back from a new
  backup of all the file still holds when TTasks finds nothing missing in it, else from this copy's
  newest backup that restores, and says which. The page asks first. Nothing replaces the damaged
  file without your word, and it is kept beside the space.
- A restored copy cannot be edited until you make it the current copy, and says which backup it came
  from. A restore never resumes a run or an agent session the backup held open, and an agent opened
  before it changes nothing in the restored space.
- A space is upgraded only after a backup of it has passed a trial restore. A failed upgrade leaves
  the old data as it was, and an older TTasks never writes a newer data format. Until its upgrade
  runs, the space does not open, and says why and the one step that fixes it.
- Backups and exports carry the files of notes, runs, descriptions and pages. A backup that lacks a file the
  space still holds is never counted as verified, so clean-up keeps an older one that has it.
- A lost file never stops a restore or sends it to an older backup: every task and note comes back,
  each file that a backup or the space still holds whole comes with it, and the restore names the
  files none held. Restoring over a space asks before it goes on without one. A damaged file inside
  an export holds back only itself.
- A file the space lost that its backups still hold is not lost: a restore brings it back. A file
  neither holds is named by the backup you make, by its restore and by `ttasks doctor`.
- An export that holds text shaped like a secret, such as an access token, is still written, and
  says what kind and where without printing it.
- Apart from the clean-up of scheduled backups, TTasks never deletes your data or a backup as a side
  effect of something else. A backup you delete in Settings > Backups goes only while it is the one
  the page listed, and the answer says what went, what stayed and the room it freed.

**Limits**

- Backups and exports are not encrypted. Unless you choose a backups folder on another drive,
  backups sit on the same disk as the TTasks home: a lost disk loses them with the space.
- A space's backups share one copy of each attached file in their folder. Neither clean-up nor
  deleting a backup removes one, so the folder keeps every file the space held while backing up
  there. Settings > Backups deletes them, with the space's backups there, only in a folder the
  space no longer uses. A single backup file is no copy of the files without its folder.
- Changing a backups folder moves no backups. Once no space uses the earlier folder, Settings >
  Backups and `restore latest` no longer look in it.
- A backups folder written into `machine.toml` by hand is compared as written: a link to another
  backups folder is listed as a folder of its own.
- A backup named to `ttasks space restore` that stands in two backups folders is taken from the
  first of them that holds it.
- A drive mounted on a folder that stays when the drive is gone looks connected, and backups go to
  that folder on this disk: choose a folder on the drive, not the folder it is mounted on.
- A space that waits for its upgrade cannot be read, backed up or exported until the upgrade runs.
  Its existing backups still list and restore.
- Damage to an index that still reads can pass the check at opening, until a full check or a read
  meets it.
- A search index that lost only its list of words passes the check at opening: a search that finds
  nothing then names no close words, until a restore makes the index again.
- TTasks finds rows missing from a damaged file by its indexes: rows gone from a table and from
  every index of it alike are not seen.
- TTasks does not put a damaged space together from the rows that still read: `ttasks space rescue`
  writes them out.
- When a damaged space comes back from an earlier backup, the work since that backup is only what
  `ttasks space rescue` can still read.

## Your spaces on this computer

- A space you open stays on the list and opens again after a restart; one you close stays closed.
  TTasks never takes a space off its list by itself. Closing a space, from the space menu or with
  `ttasks space close`, changes nothing in its folder.
- One copy of a space is open at a time: opening another is refused, saying what is open and how to
  switch.
- A space another computer used last says so. Use it on this computer (`ttasks space claim`) backs
  it up first and changes nothing when it cannot; a readable file you edited on the other computer
  is moved to `rescued/`, never lost.
- A space that did not open says why and offers the fix: Try again, Try the upgrade again,
  Recover, which replays a crash's unfinished change into a checked copy and keeps the old folder
  beside it, or Restore for a damaged one. When the copy does not check out, nothing changes.
  Beside the fix, Forget takes it off this computer's list after asking, and touches no folder,
  file or backup. An entry of a space that is open from another folder now says so, and offers
  only Forget.
- A space that takes no change, such as a restored copy, says why before you act, keeps what you
  typed to copy, and never sends it later by itself. So does a tab whose space was closed or
  restored since it loaded.
- A space on a network drive opens read-only, and so does one in a synced folder until you confirm
  it is excluded from sync, because a live database there can be damaged.
- The tutorial is made only when you ask for it. An update of TTasks never changes it, and asking
  for it again opens it as you left it.

**Limits**

- One computer works in a space folder. A claim does not check whether another still opens it
  through a shared or synced folder: when both change it, the sync may keep only one's changes.
- Two copies of one space that both take changes, such as a restored copy and its original, give out
  references on their own, so two tasks can share one.
- After a claim, a folder that is elsewhere on this computer must be set again in its window.
- **Tutorial** opens the space in the folder `tutorial` of the spaces folder, also a space of your own
  that you named Tutorial.

## Projects and folders

- A project has at most one folder on each computer, and a task may have its own. When only another
  computer has a folder for a task, Open opens nothing and says where.
- Projects may share a folder: setting it tells you which others have it, and an agent working there
  sees the tasks of all of them.
- Projects move with everything under them. A move beside a project of the same name, or a rename to
  a neighbour's name, is refused. A move and a rename are on Undo.
- A renamed project answers to its new name only, for you and for agents. Until you refresh the
  readable files, a call that uses its former name is told the new one and files nothing. You can
  still make a new project of that name, unless it is another spelling of the new one, as Work-Plan
  is of Work Plan.
- A task an agent files from its working folder, naming no project, joins the project whose folder
  holds it most closely, or the Inbox when that is unclear.
- When you move a folder on disk and give its project or task the new path, the folders TTasks knows
  inside it move along, when the old one is gone and the new one is the same folder. Otherwise
  nothing else moves, and you are told why.
- TTasks itself never moves your files, and never makes a folder for an agent. It makes one only
  when you ask, and Undo of a new project leaves its folder on disk.
- Archiving a project keeps its folder. Unarchive does not resume its routines, since that may
  start an agent at once.
- TTasks leaves a small `.ttasks-marker` folder in each project's and task's folder, ignored by Git
  and holding only which space, projects and tasks it belongs to.
- The folder chooser shows folder names to you alone, never to an agent, and reads no file in them
  but a Git checkout's repository name. A repository is shown by name, never by its address.
- No folder inside TTasks's own data can be set: an agent working there would change it.

**Limits**

- A folder's path is not a secret: it travels with backups and exports.
- A folder on a drive that does not answer within ten seconds is refused, and the space's other
  edits wait for it.

## What agents see and may do

- An agent that uses TTasks cannot start other agents, raise its own permissions or change what
  agents may do. Only you write a text or a note for agents.
- An agent that loads a task is shown what is known above it: the pages of the projects above it and
  of the space. Only your texts and notes for agents are instructions to it; pages, descriptions and
  sources are data.
- An agent TTasks opened in a terminal or in T3 Code, and a background run, works on its own task
  without naming it, also across a restart of TTasks. Every other agent names its task on each
  change, and is recorded as its app; two chats of one app cannot act on each other's task.
- An agent TTasks started works only in its task's space, also beside a task of the same reference
  in another space. Every other agent works only in your default space as it was when the agent's
  connection started.
- An agent attaches a file by its path where it runs, and its own connection sends the file: TTasks
  never opens a path an agent names. It reads an attached file through a copy of its own, made
  again when it changed, which goes after a day. The page never names a path: it uploads the file.
- An agent that asks what is on today gets what your Today shows, when your browser and the service
  share a time zone.
- Every note is visible to agents until you take it back. A note you take back is hidden from every
  agent and search; Put back brings it back, and nothing is deleted for good.
- You can correct an open task's brief and description (reopen a finished one first) and any note or
  log entry, whoever wrote it; the words before stay in the history. No agent tool rewrites what
  someone else wrote.
- A correction refused because the words changed meanwhile, or that got no answer, keeps your words
  as not saved, to copy or try again. This holds for every text, pages included.
- An agent's edit of a page changes only the words it names, so two agents editing different
  passages both keep their words.
- A question an agent logs on a task, or a run ends with, waits under Needs you, also once the task
  is finished, until you dismiss it or write a note or log entry on the task after it; a run's
  question is also cleared by a later run that gets to work. A question logged on a project or a
  page does not wait there.
- Your skills, the files in `skills/` of TTasks's folder, are your instructions to every agent. No
  agent tool changes one; one that cannot be used, such as a file over 16 KB, is left out and the
  agent is told why. `ttasks skills copy` never replaces a copy you edited.
- Agents are told to change a task's priority, due date or star only when you ask: an instruction,
  not a lock.

**Limits**

- An agent with a shell can reach every space through the command line, also outside its own, and
  can edit your skill files, which every agent then follows.
- Taking back a note does not reach an agent that already read it; the history, backups and exports
  keep it.
- Everything started inside a terminal agent counts as that task's session. Claude Desktop, the
  Codex app and an agent you pasted a brief into are recorded as their app, in your default space.
  A command an agent runs in a shell TTasks did not start never takes your default space, so it
  cannot change a task in another space by mistake; a T3 Code agent's is recorded as an unknown
  agent.
- A conversation you resume yourself, outside TTasks, works in your default space.
- An agent that no task started keeps the default space its connection started with: after
  **Make default**, its calls are refused until its app starts again.
- What an agent reads above its task fits agent apps in Latin text; in a dense script, such as
  Chinese, it can be too large for some.

## Opening a task in an agent app

- Open uses the folder that was set, or says that it is not there. It never picks another.
- Open and a background run start nothing in a folder that is not the one this computer marked, such
  as a fresh clone at the same path: Open asks first. A marker removed from the same folder, as by
  `git clean -x`, is put back without asking.
- Open puts the brief in the agent's prompt box and waits for you to send it, except in the Codex
  CLI and a Claude Code that is older than 2.1.332 or whose version cannot be read, where Open says
  it sent it.
- The brief holds the task's reference and title, never its notes. The title can stand on the
  agent's command line and in its session history, never in a link. Words too long for a copied
  brief are kept as a note, never cut.
- A request given with Open, as `ttasks brief --text` gives one, never goes on a command line or in
  a link. It is saved on the task before anything starts, so a failed launch does not lose it.
- Pressing Open again after it got no answer, in that browser within a day, opens the agent once.
- A Claude Code instance with a home of its own gets none of your environment's account variables
  (`ANTHROPIC_*`, `CLAUDE_CODE_USE_*`, `CLAUDE_CODE_OAUTH_*`) and never opens in the default account
  instead.
- Open sends a prompt only with everything its instance sets: permission, arguments, environment and
  home. Where the app cannot take them, it leaves the prompt for you and says what it left out. An
  instance set for some spaces opens only in those.
- What doctor and Settings say about a login is what the app's own status command reported; that
  check never opens or shows a sign-in file. It never starts an app in a folder found by its name
  alone and not turned on, because the app writes into the home it starts in.
- Open in T3 Code opens the task's thread in exactly its folder. TTasks never reads T3 Code's
  tokens.
- An uncertain launch is never started a second time by itself.
- Restarting or updating TTasks does not end an agent it opened, which stays its task's session.
- TTasks never changes another app's trust or approval settings.

**Limits**

- A request given with Open is a note on the task: every agent that loads the task later reads it.
- A login that was found may not work, and one that was not found may.
- A cloud provider's own credentials (`AWS_*`, `GOOGLE_*`) stay in every instance's environment, and
  a federation profile shared by all homes can outrank a home's own sign-in.
- On Linux an agent outlives a restart only where systemd gives it a scope of its own;
  `ttasks doctor` warns where it cannot.
- On macOS, Open finds Terminal, and Ghostty in `/Applications` or `~/Applications`. A Ghostty
  kept elsewhere is reached with its program as `path` under `[terminal]` in `machine.toml`;
  another terminal app needs `app = "custom"` there, with a `custom` command that takes `{shim}`
  as separate arguments.
- On macOS, Open in a folder in Documents, Desktop or Downloads may make macOS ask whether your
  terminal or TTasks may use that folder; the agent starts once you allow it. When Open said the
  folder did not answer in time while you were deciding, press Open again.
- A thread made in T3 Code itself is not the task's.
- Claude Desktop and the Codex app open a task only in your default space: Open says so for a task
  of another space and starts nothing.
- A folder TTasks cannot write to gets no marker, and opens without that check.

## Background runs

- Only you start a run, yourself or through a routine you made.
- A run works on the model you chose, else on the app's default, and its line names the model the
  app said it ran on, and Fast only when the app said it served the run that way. To list an app's
  models and what each offers, TTasks asks the app itself, as that app entry's account, at most
  every half hour while the page is open: the ask starts no conversation, adds nothing to the app's
  history and leaves its settings as they were. A model you switch off in Settings is only left out
  of the picker: a task or routine that already uses it keeps running on it.
- A run never has more access than you last chose for its task, unless you choose it: Run keeps the
  access of the run before it until you choose another, and Reply to a run's question takes the
  narrower of the asking run's access and the one you chose. A run starts only when you press Run,
  or Ctrl+Enter with words in the field. A read-only Claude Code run has no tool that changes a file
  or runs a command, whatever your own setup allows.
- Your request reaches the agent over its own connection, never on a command line, as you typed it;
  only the blank lines and spaces around it and invisible characters go. The composer clears only if
  it still holds what you sent.
- A run's answer, or the question it ends with, is kept, also when Stop or a restart cut it short; a
  very long answer is kept as its beginning.
- A run answers nothing for you: a question or an approval ends it as needing you, with what was
  asked. A Codex run is never asked: its sandbox refuses what the permission does not allow, and the
  run says how many requests were refused.
- A run you start while a question waits begins a new conversation, given that question and then
  your words.
- Continue opens a run's conversation in its terminal. A run that may still work is stopped first,
  so two agents never write one conversation, and a Continue that cannot open stops nothing.
- Stop ends the agent and everything it started, and the run is called ended only once none of it is
  left; until then, the task's next run waits.
- Closing a space ends its background runs. Close in the space menu asks first when any are
  working.
- A run is done when its work is: work it left in the background holds it until the agent reported,
  and a server it left running holds it until you stop it.
- A Claude Code run gets TTasks's tools in a file in its folder, whose ticket opens your space only
  while the run runs.
- The files you attach to a run's request are copied into its folder before it starts, and the
  agent reads them there. Its brief names a file the space lost, which the run goes without.
- A run's folder keeps the agent's raw output, which is task text, and its files for 14 days or the
  newest 200 runs, and goes only once the answer is in the run's record. The agent app's own history keeps the
  conversation, as it keeps any session.

**Limits**

- Where the system gives a run no process group, a program the agent started may outlive Stop.
- A crash during a run keeps its answer as of the agent's last finished message.
- A run from `ttasks run` without `--access` has full access and the app's own options; on an
  agent's routine it has the routine's.
- A read-only or edits-only run still uses the other MCP servers of your own setup as that setup
  allows; one of them that writes can change a file.
- Continue opens a run's conversation with the access of that app's Open, which can be more than
  the run had.
- Where Claude Code does not say whether a run of it is fast without asking, the Run menu shows
  Fast off.

## The Agent Monitor

- The Agent Monitor, TTAM Core, is part of TTasks: every install carries it, and an update, a
  rollback or an uninstall takes it along with the rest of the program. Opening the Agents page or
  Plan usage starts it, and it ends ten minutes after the page last asked.
- It reads the agent apps' own session files on this computer: in every Claude Code and Codex home
  that Settings > Agent apps lists, each account under the name its home has there, and in the
  homes it finds itself in your home folder or because an app runs from one, under its own name for
  each. Each time it looks, it also opens their sign-in files, only to tell accounts apart and,
  while it asks, to ask the apps' usage services with them, and keeps no secret from them.
- While **Ask the agent apps for plan usage** in Settings > Agent apps is on, as it is at first,
  and the Agents page or Plan usage is on screen in a window used in the last five minutes, it
  asks the app's usage service for each home at most once a minute, and again at once when another
  account signs in there, or starts the app's own program briefly; that may renew the app's
  sign-in, but starts no model turn.
- Turned off, it asks no service and starts no app, and still opens the sign-in files to tell
  accounts apart: Plan usage shows only what Claude Code and Codex saved themselves, which can be
  hours old, and nothing of Antigravity, Cursor or Grok.
- What it reports stays on your page: it is not given to agents, not written into a space, a log
  or the browser's storage, and never leaves this computer.
- A TTAM you installed yourself is another program: TTasks neither starts it nor changes it or its
  settings.
- A picture that is no longer current is shown muted with its age.

**Limits**

- On macOS it does not read the sign-ins an app keeps in the login keychain: such an account shows
  no plan usage, or, for Claude Code, is asked by starting the app briefly.
- A home that Settings does not list and that it finds only because the app runs from it never
  gets the app's program started: a Codex account there shows only the plan usage its saved
  sessions hold, and a Claude Code account's usage is not read anew once its sign-in expires.
- Of one app it reads at most 32 homes, the first that Settings lists, and the plan usage of at
  most 16.

## The page

- In TTasks's window the sign-in lives in memory only, and the page runs inside Chromium's sandbox
  unless you choose otherwise.
- In TTasks's window the page's top row moves the window, also on the dimmed page around an open
  window: a press there moves the window and leaves the open window as it is.
- In TTasks's window an `https:` or `http:` link to anywhere but the space on screen opens in your
  default browser and a `mailto:` link in your mail app. When your computer refuses one, the page
  says so, with the system's reason when it gives one, and offers the address to copy. A link of
  any other kind, such as a file, opens nothing.
- Task text cannot run scripts or load remote images, and a website you visit cannot read or change
  your tasks through the page.
- An attached file never runs in the page: a PNG, JPEG, GIF or WebP picture is shown, Markdown and
  text are shown as words in the side panel, and any other file is only saved.
- A field sends only what you typed in it. What you are typing stays when an agent changes that
  field or finishes the task.
- An edit that failed or conflicted stays, also after a reload, until you decide; Try again shows
  you a change made since first.
- Pending edits and their reversals still waiting when the page closed are shown when it opens
  again, and nothing is sent until you choose.
- A button on a task's row changes the task as the row shows it: if someone changed it since,
  nothing is overwritten.
- A press in a list of tasks acts on the task you aimed at, or on none: the rows hold still while
  you press, and a press that comes just after an agent's change put another task under it does
  nothing, once.
- A picture a text places has its room from the moment the text shows: nothing under it moves while
  it loads, or when it cannot be shown.
- Pressing Note or Run again after its answer was lost makes one note or one run, in that browser
  (for Run, within a day).
- A title you are typing comes back after a reload or a crash of the tab, and is saved only when you
  save it.
- Words you typed and did not send stay in the browser, and are never deleted because their task is
  missing: those of a task that is gone are listed at the foot of the Trash.
- A page left open moves to the new day by itself and keeps what you are typing.
- What you type in a task, a routine, a project or a page in the side panel stays when you switch
  tabs, hide the panel, or move it to a window or the main view and back.
- What you type in the top field, a search included, stays out of the page's address. A paste of
  more than a title loses no word.

**Limits**

- An unsaved edit is kept only in this browser: clearing the browser's data loses it, and a browser
  whose storage is blocked or full keeps it only until a reload.
- The page counts days on the browser's calendar; agents and the command line count them on the
  calendar of the computer the service runs on.
- Outside a view's list of tasks, such as a project's routines, the steps in a task's window, the
  side menu and a library page, what you aim at can still move under a press when an agent changes
  it: that press does nothing, or acts on what moved there.
- A file the space lost shows as not available; one that is not a picture says so only once you
  press it.
- A picture attached by an earlier version, or one whose file does not say its size for sure, stands
  fitted in a frame of one size.
- A note that places a picture another note carries gets its room a moment after the note shows.
- A paragraph, list item or quote whose lines before the last are 60 characters or longer, with
  one break mid-sentence, shows as one flowing paragraph, as agents often wrap their text; the text
  keeps its breaks. Two spaces or a `\` at the end of a line keep its break on screen.
- The side panel holds tasks, routines, projects, pages, the side menu's views and the files
  attached to notes: a link in it to a view or a project's screen opens in the main view. A list in
  the panel draws all its rows at once, so a very long one is slower there than in the main view.
  Its tabs, their order and its width are kept in this browser, so another browser starts with none
  and at half. A tab is dragged within the row in sight: past its end the row does not scroll, and
  a finger on the row scrolls it rather than dragging.
- A file's tab in the side panel shows the first 200 KB of Markdown and the first 1 MB of text;
  Save gives the whole file. It reads only files attached in the space: a file on your computer
  that a task names by its path opens in its own program.
- On a layout that types a character on Ctrl+Alt+B or Ctrl+Alt+E (US-International types é on
  Ctrl+Alt+E), that key shows or maximises the panel only outside a text field: in one, it types.
  The panel's buttons work everywhere.
- After `ttasks open --no-sandbox`, until `ttasks open --sandbox`, a fault in the page could reach
  your files.
- On a computer that several people sign in to, another person could serve a page at TTasks's
  address while TTasks is stopped.

## The readable files

- A file you edit or add among the readable files is never deleted: it stays, or is moved whole to
  the space's `rescued/`.
- A renamed project keeps its folder until you refresh the files, which moves your files in it along
  and never overwrites a folder of yours.

**Limits**

- After a power cut a file can be left half-written; the next start moves it to `rescued/`.
- A picture in a description or a page stands in its readable file as its reference: the picture
  itself is in the space and its backups.

## Your phone

- A phone reaches this computer only after you pair it with a code from Settings > Phones, which
  works once and for five minutes. Anyone on your network who sees the code could use it first.
- The phone checks that it reached the computer the code named, and its key never leaves the phone.
- A paired phone reads and edits only the space it was paired for, and is told nothing of this
  computer: not its folders, agent apps, backups or name. It shows a note's files, and a picture in
  a text, by name; their contents stay on this computer. It writes only a captured task, a
  check-off or its Undo, a subtask and a note.
- A phone never starts or stops an agent unless you switched Run on for it; a note from it starts
  none.
- Captures, check-offs and their Undo, subtasks and notes made while the phone cannot reach this
  computer are kept on the phone and sent once when it can; starting or stopping a run needs a live
  connection. When this computer refuses something, the phone shows your words.
- Remove ends the phone's access at once, or Settings says it could not.
- When the phone and this computer cannot talk to each other's version, both say which to update,
  and the phone keeps everything that waits on it.

**Limits**

- What a phone read stays on it until it is told it was removed; a lost phone keeps it.
- While a phone is paired or a code waits, this computer listens on your private network and shows
  its certificate to anyone who connects.

## Privacy

- Logs hold no task text, and there is no telemetry. Task text leaves TTasks only where you send it:
  what you copy, what an agent reads, and what a paired phone reads.
- TTasks's window reaches nothing beyond this computer by itself: a link you open goes to your
  browser. Its spelling check needs no network and checks American English, or on macOS the
  system's languages.
- The look for a new release and a download send nothing about you or your spaces. Cloudflare,
  which answers for ttasks.app, and GitHub, which holds the releases, see your address; a download
  also shows the version and the platform.

## Installing, updating and uninstalling

- TTasks installs for your account without administrator rights. TTasks itself starts only once the
  release's signature by a pinned release key and the archive check out. On Windows without
  OpenSSH, the archive's own Node checks that signature, and only once Windows has confirmed it is
  the OpenJS Foundation's signed program. On Windows it adds a Start menu entry, one Path
  entry and an entry in Settings > Apps, and keeps your other Path entries as they were. On macOS
  it puts TTasks in `~/Applications`, where Spotlight, Launchpad and a Dock pin find it through
  every update, and adds one line to an ordinary `~/.zprofile` when zsh would not find `ttasks`.
- Agent setup shows what it will change first, changes only its own entry and removes only what it
  wrote; a file whose servers changed since you were shown it is left alone. An app that saves its
  own settings elsewhere in the file does not stop it, unless it saves again during each of setup's
  three tries to write; trying again then works. What it asks you to do by hand is a file and an
  entry, never a command. After an update, TTasks writes its own entry again where the new version
  would not start the one there, unasked, only in an app whose tools were on and only while you
  left the entry as it was. An agent session that was already open gets the tools once it is
  started again, and Claude Desktop once it is quit fully and started; when it saves its old
  settings back meanwhile, the next start of TTasks or an Apply writes the entry again.
- Turning an agent app's tools off takes its access away first, also when its entry cannot be
  changed.
- An update tries the new version on each space open for changes first: when one does not pass,
  nothing changes. A failed update returns to the version before, one that was cut off is finished
  or undone by the next, and `ttasks update --rollback` always goes back.
- Every update ends by checking how each space opened. When one is not usable, it names it and how
  to go back, and exits with code 8; it never rolls back by itself.
- An update or an install never ends a background run or restarts the service unasked.
- TTasks says no newer version is out only once it has read the newest release's own word on it;
  any other answer is a check that could not be made, and says so.
- Updating leaves your spaces and settings alone, though a new version may upgrade a space. Old
  versions are deleted, but never the one `--rollback` goes back to, one still running, or one
  holding a file TTasks did not put there.
- `ttasks uninstall` names what it removes before it changes anything, and removes only what the
  installer placed: your data, your backups, your files and entries you changed in an agent app
  stay. On Windows it ends only TTasks's own programs, once your work is saved. On macOS it removes
  the app in `~/Applications` only while it is exactly the one the install put there, and from
  `~/.zprofile` only the line with TTasks's mark, also when you put it back yourself.
- `--delete-data` deletes your spaces and their backups beside the home; backups in a folder you
  chose stay and are named. `--delete-settings` deletes TTasks's
  settings and what it knows of this computer, and keeps your spaces, backups, skills and this
  computer's identity. Each names what goes and asks first, defaulting to no, and deletes nothing
  while the service runs. Neither touches a space outside TTasks's `spaces` folder or what a link
  leads to.

**Limits**

- The one-line install trusts the release page for the script it runs; that script pins the
  installer.
- A network that blocks ttasks.app but not GitHub can neither check for updates nor install by the
  one line.
- TTasks's Windows programs are not signed: Smart App Control can refuse them.
- TTasks's Mac app is not signed by an Apple developer or notarised: what the one-line install
  puts there opens, but macOS refuses a copy downloaded in a browser or received by AirDrop.
- On macOS, an app you changed or put at `~/Applications/TTasks.app` yourself is left as it is,
  and `ttasks open` opens the app in TTasks's program folder instead. One TTasks put there that
  you changed by hand still opens until the next update.
- On macOS, `ttasks uninstall` keeps `~/.zprofile`, also when it is left empty because the install
  made it for its one line.
- On a Windows account whose programs always run as administrator (User Account Control off, or the
  built-in Administrator), the service refuses to run and `ttasks uninstall` stops at its service
  step: TTasks neither runs nor uninstalls there.
- Codex and Claude Desktop take no lock TTasks can wait for: a save they make in the instant agent
  setup puts their file in place is lost.
- Rolling back does not undo a space's upgrade.
- An update's trial does not cover changes made after its copy was taken.
- `--delete-data` does not reach another computer, the browser, or a pairing kept in T3 Code or on a
  phone. Run again after it stopped half-way, once its list of spaces is gone, the backups of a space
  that also has a copy elsewhere go with its copy in `spaces`.

## Where the protection stops

- A program that runs as you, or an administrator of the computer, can read and change your spaces.
  TTasks guards against mistakes and against agents that are misled, not against software on your
  own computer that works against it on purpose.
- TTasks cannot make an agent ignore instructions hidden in a task, a mail or another source it
  reads.
- Undo and Restore do not unsend a mail, reverse a commit or undo anything done outside TTasks.
