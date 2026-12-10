# Connect your agent apps

TTasks works with the agent apps you already use: Claude Code, Codex and the Codex app, Claude
Desktop, and T3 Code. Each app keeps its own sign-in.

Connecting an app does two things, and you choose each:

- **Open tasks in it**: a task's Open button starts the app on that task, in the task's folder.
  See [Hand a task to an agent](./open-in-an-agent.md).
- **Give it the TTasks tools**: the app can read and update your tasks while it works, also in a
  session you started yourself.

## Turn an app on

Open Settings > Agent apps. TTasks lists each agent app it finds on this computer, with whether
the app is signed in. Turn on what you want, look at **What changes**, and press **Apply**.
Nothing is written into an app before you press it, and **Show exactly what is written** shows
every line. The first opening of TTasks offers the same choice.

An app that is open already gets the tools when it starts again. Claude Desktop needs a quit and
reopen.

An agent you start from a task, with Open or Run, works in that task's space. A session you start
in an app yourself works in your default space: **Make default** in the space menu chooses it, and
an app that is open already works there once it starts again. Claude Desktop and the Codex app open
a task only in your default space. A conversation you resume yourself, outside TTasks, works in
your default space; press Open on the task to go on in its space.

From a terminal, `ttasks setup agents` shows what it would change, and `ttasks setup instances`
shows the apps Open can start; each prints the command that applies it. `ttasks setup t3` pairs
TTasks with T3 Code. For another app that speaks MCP, such as Cursor, Gemini CLI, OpenCode, Zed or
VS Code, this prints the entry to add by hand:

```sh
ttasks setup agents print --app <name>
```

## Choose the models it offers

In Settings > Agent apps, **Models** under an app that runs tasks lists the models its account
offers. Switch off the ones you never use, and the picker beside **Run** and in a routine leaves
them out. A model the app adds later is on, and a task or routine that already uses a model you
switch off keeps it.

## What an agent can do with the tools

An agent with the tools works in the space it was given and can:

- see what is on Today, search your tasks, and read a task with what is known above it;
- add tasks, log its progress and questions, and keep a task's brief and details up to date;
- finish a task with its outcome, and reopen one;
- read and write pages in the Library;
- make and arrange projects, and move a duplicate task to the Trash.

What an agent may not do, and what counts as an instruction to it, is under
[What agents see and may do](../promises-and-limits.md#what-agents-see-and-may-do).

## See what agents did

Activity and the Agents view show what agents did and do: see [See what agents do](./agents-at-work.md).

## How agents work your tasks

Agents follow skills: short instructions on how you want tasks written, sized, sorted and worked
on. TTasks has its own, and you can change them. `ttasks skills` lists them, and
`ttasks skills copy <name>` gives you a copy to edit in `~/.ttasks/skills/`.
