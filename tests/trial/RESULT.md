# Step 3.3: do the readable files help an agent?

Run on 2026-11-28 on Windows 11, on the owner's subscriptions, read only, one pass: Claude Code
with Haiku and Codex with Luna, the twenty tasks (21 runs) in each arm, each arm in a world of its
own: a tree space with 400 seeded tasks. Arm `tools` is the trial as it ran in step 1. Arm `files`
also lets the agent read the space's readable files and ends each request with one sentence that
the file `get_task` names is there to read. On a tree space `get_task` names the task's file in
both arms. Each agent may also read its own instruction folders, in both arms.

## The numbers

Tokens are input tokens as the agent reported them (cached included), in thousands, over the runs
that succeeded: a run stopped at a prompt reports none. Calls are every tool call of a run:
TTasks's and the agent's own (a file read, a search, a command). Each cell is the median, then
the least and the most.

| agent, arm | succeeded | checks passed | input tokens (k) | output tokens | tool calls | TTasks calls | own calls | runs that read a file |
|---|---|---|---|---|---|---|---|---|
| Claude Code, Haiku, tools | 18/21 | 16/21 | 390 (290 to 696) | 2,571 (1,367 to 5,604) | 11 (6 to 23) | 9 (5 to 20) | 2 (0 to 3) | 0/21 |
| Claude Code, Haiku, files | 13/21 | 12/21 | 501 (406 to 806) | 3,715 (2,755 to 6,357) | 13 (6 to 21) | 4 (2 to 11) | 9 (4 to 14) | 21/21 |
| Codex, Luna, tools | 21/21 | 19/21 | 502 (210 to 903) | 3,555 (1,768 to 5,648) | 18 (8 to 43) | 16 (6 to 40) | 3 (1 to 8) | 0/21 |
| Codex, Luna, files | 20/21 | 18/21 | 611 (419 to 1,835) | 4,848 (2,455 to 12,996) | 20 (12 to 42) | 15 (0 to 32) | 6 (0 to 12) | 8/21 |

By kind of task, the median input tokens (k) of the runs that succeeded, tools against files:

| agent | date lines (1, 4, 6, 10, 13, 16, 19) | keep or change a page (2, 3, 5, 7, 8, 12, 15, 20) | answer from the library (9, 11, 14, 17, 18) |
|---|---|---|---|
| Claude Code, Haiku | 340 against 482 | 451 against 501 | 342 against 571 |
| Codex, Luna | 324 against 551 | 534 against 745 | 446 against 452 |

The counts of step 1 hold in both arms: the area's date rule was read in every date run that ran
(a page's file read counts as reading the page). Task 9 used the corrected column in both of
Codex's arms; Claude's run in arm `tools` used the old one and its run in arm `files` stopped.
Both edits of task 15 stood except where Claude's 15b stopped, and no arm made a page with a
title another page has. As in step 1, no run put the rounding decision of a finished task's log
on a page.

## What the agents did with the files

- **Claude Code read them in every run, in place of TTasks's tools.** It read its task's file in
  21 of 21 runs, then listed the folder and read pages and other tasks' files: 98 files over the
  21 runs (41 tasks' files, 40 pages, 16 projects' `_index.md` and the README), 42 listings and 15 searches, where in arm
  `tools` it called `read` and `search`. Its TTasks calls fell from 9 to 4 a run.
- **Claude Code tried to write the files** in 4 runs (10, 12, 15b, 16): an edit of its task's file
  to put the answer in, or of a page's file to change the page. Read only, the edit was refused
  and the run stopped there, so the work was lost. With write access the edit would have gone
  into a file the service rewrites from the space, not into the task.
- **Claude Code left the files for the space's folder** (its database and settings) in 3 runs,
  and stopped at that prompt. It did the same twice in arm `tools`, from the file path
  `get_task` names. Of its 8 stopped runs in arm `files`, 4 are the edits, 3 the space's folder
  and 1 a shell loop over the files.
- **Codex read the files in 8 of 21 runs**, mostly its task's file and its project's folder, and
  went from there to the space's folder in 2. In task 3 it read a sibling task's file ("Which
  clinic do we test on second?"), answered it and finished it: task 14's own run was then
  refused, as its task was done. In a first pass of this arm, which broke for another reason, it
  also listed TTasks's own state folder in the world's home and read the files' record there.
- **Neither agent opened a file in arm `tools`**, though `get_task` named one in every run.

## Reading

1. The files do not help these agents: in both, arm `files` costs about a quarter more input
   tokens and a few more calls per task and passes as many checks or fewer.
2. No kind of task gains. Claude's lookups cost most more (342k against 571k), and Codex's date
   lines (324k against 551k); only Codex's library answers cost the same.
3. Told about the files, Claude Code uses them instead of the tools, writes to them and walks
   out of them, so a read-only run stops; Codex sees other tasks there and does their work.
4. The tools already give an agent what the files do. The files add a second way in to the same
   facts, and a way out to work the run was not asked to do.
5. No sentence of the instructions or the skills should change: they should not point agents at
   the files. To consider: the digest's `File:` line gave no agent anything it used, and Claude
   Code followed its path out of the folder twice in arm `tools`.

## What the numbers cannot show

One pass of each arm, on the smallest model of each agent: a spread inside an arm (210k to 903k)
is larger than the gap between the arms' medians, so a second pass could move each median. The
direction is the same in both agents and in five of the six kinds of task. Not run: the middle
models (the small models' result is clear enough), a run with write access, and an agent that
works in the files' folder from the start, where reading the files is its only way in.
