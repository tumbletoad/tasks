# Plan

What TTasks still becomes, in the order it is built. [`VISION.md`](../../VISION.md) says how it
should feel. What is built is in the code, its tests and the history; this file holds only
what is not.

## Next

- **The library fills itself.** Ingestion: a run reads the person's sources (mail, tickets,
  notes) by itself and makes tasks and sources from them, never twice. The owner sets when it
  starts.
- **The phone away from home.** The stores' test tracks, and the app for iOS beside Android. A
  relay for use away from home, with encryption that ends on the phone and on the computer, so
  the relay passes bytes it cannot read. Push messages when a run needs the person. A browser on
  another device through the same endpoint and rights. The phone's own first opening.
- **Differences between versions:** the difference between two versions of a page, and of a
  project's or a task's description, opened from the list of earlier versions.

## Before 1.0

- Scale on Windows and Linux measured again on the tree: it was last measured while the tree
  was read through the older views.
- The Windows programs signed, before the first public Windows build.
- The checks that need a person at a real Windows 11 and Ubuntu 24.04 computer. They hold back
  no step:
  - install, the service started at boot and at sign-in, cold bridge starts after a reboot, and
    the unattended Refresh;
  - Open with the exact folder and the brief in each agent app, Open that joins a running
    session, and Open again after a session ended, with a real terminal and agent app;
  - `ttasks setup agents`, `--apply` and `--remove`, and Settings > Agent apps, in real agent
    homes;
  - the modes T3 Code gives its runtime file and `userdata` folder under umask 002;
  - a background run with the real Codex and Claude Code on Ubuntu, and Stop there;
  - `ttasks update --rollback` after a migration on a real install.

## Later, in this order

One rule carries every stage: **a space has one home, and only the home writes.** Every other
device is a client of the home.

1. **Sealed backups** kept on a server, sealed on the computer with a key only the person holds.
2. **Hosted spaces,** after a short trial: one hosted space gives a computer a snapshot, sends
   it a later page edit, and answers a search on that copy and a connector call at the same time.
   Its result decides between a full read copy and reads from the home. The home then moves to a
   server that runs the same service with one SQLite file per space; each computer keeps a read
   copy kept current by a stream of every commit's changes, and writes go to the home with their
   request ID and version. Offline, reads work and writes wait as drafts. Moving a space's home,
   in either direction, is one stated procedure, and a way to remove something from the history
   for good comes with it. A hosted space is readable by its server and encrypted at rest,
   because search and connectors need that; a person who wants no server to read their work stays
   local.
3. **Connectors** that let hosted assistants such as Claude and ChatGPT reach a hosted space.
4. **Teams.** The home is a server that is always on. Each member signs in as themselves, tasks
   and projects get an assignee, and rights are owner, member or viewer per space. Agents run on
   each member's own computer.

What the local design keeps true now, so these stages need no rewrite: one home recorded in each
space; every change an operation with a request ID, an actor and a commit number; the app
reaches a space only through the service's API; tables name actors, never "the user";
references come from the home only; bodies are text in rows, and attachments, when they come,
are files named by their hash; the space service (read, write, search, the feed) and the device
service (folders, starting and stopping agents, the agent apps' sign-ins) stay apart in the
code.

## Not planned

- No block editor and no live co-editing: Markdown with versions is enough for a library that
  agents mostly write.
- No importer: agents recreate work from other tools through TTasks's own tools.
- No revert of one earlier change: Undo and Redo in order, and a page's earlier versions, are
  enough.
- Not yet: turning a task into a project (move its subtasks and pages instead), pages private
  to one team member, attachments, and folders that are addresses. The stored shapes leave room
  for them.
