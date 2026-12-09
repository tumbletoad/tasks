# Hand a task to an agent

Open a task in your agent app with one press. The app starts in the task's folder, already
pointed at the task, and the agent reads what is known about it through TTasks.

## Open a task

1. Open the task's window.
2. Press **Open in Claude Code** (or the app you set up) at its top, or Ctrl+Shift+Enter in its
   field.

The app opens with a short prompt that names the task; most apps hold it in their prompt box for
you to send, so you can add what you want the agent to do. Claude Code and Codex open in a
terminal: Settings > Terminal chooses which one. On macOS that is Ghostty when it is in
`/Applications` or `~/Applications`, and otherwise Terminal. In T3 Code, each task has one
thread, and Open again brings it forward.

A task's row has the same button. To choose another app, use **Open with another agent**, the
arrow beside Open.

## What the agent is given

The agent loads the task through the TTasks tools: its title, brief, description, your notes and
its recent log, and what is known above it, from the project it is in up to the space. That
includes the brief of each level and the pages of their Library. It is told to read the pages
that matter for its work and leave the rest.

The app starts in the task's folder. A task without a folder of its own uses the nearest one
above it, and with none at all, the space's TTasks work folder. See [Projects](./projects.md).

While the agent works, its session shows in the task's notes and log, and what it changes shows
in Activity.

## Without the tools: Copy

**Copy**, beside Open, puts the same prompt on your clipboard, to paste into any app with the
TTasks tools.
Shift-click copies the context pack instead: the task's text, its notes for agents, its sources
and recent log, for an app that has no tools at all. A task shows Copy when no app is set up for
Open on this computer.

## A project or the whole space

A project's screen has the same Open, or Copy: the agent reads the project and what is under it.
Use it to sort a project's tasks or work through several at once. The Library view has the same
for the whole space.

## Let it work in the background

With Claude Code or Codex set up, **Run** beside the field at the foot of the task's window lets
the agent work on the task in the background while you do something else. See
[Let an agent work in the background](./background-runs.md).

What Open and a run do, and never do, is under
[Opening a task in an agent app](../promises-and-limits.md#opening-a-task-in-an-agent-app)
and [Background runs](../promises-and-limits.md#background-runs).
