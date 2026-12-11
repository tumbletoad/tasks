# See what agents do

Two views in the side menu follow your agents: **Agents** shows what they are doing now, and
**Activity** what they did.

## Agents

The Agents view lists the tasks agents work on, in groups:

- **Needs you**: a run that stopped to ask you something, an agent in a terminal that waits for
  you, and every question an agent asked on a task. Reply to a run under its question, and to an
  agent in a terminal in that terminal. A question on a task you answer in the task, or press
  **Dismiss**.
- **Working**: the tasks a background run or an agent works on now.
- **With an agent**: tasks whose agents are in any other state.
Under them, a heading for each of the last seven days lists the tasks agents and routines changed
that day, or whose runs ended then. A run that changed nothing still says what came of it.

Each row is an ordinary task: open it to see its updates, with its runs, **Stop** and what changed.

Below them, **On this computer** shows the other agents running here. The gauge beside
**Settings** at the foot of the side menu opens **Plan usage**: how much of each account's limits
is used, and when each resets. An account in a Claude Code or Codex home that Settings > Agent
apps lists has the name Settings gives that home; one in a home the monitor found itself has the
monitor's name for it. To show the figures, the monitor asks each app's usage service; to have it
ask nothing, turn off **Ask the agent apps for plan usage** in Settings > Agent apps.
Both come from TTasks's Agent Monitor, TTAM Core; when the view says
it is missing, see [Mend TTasks](./update-and-remove.md#mend-ttasks).
What the monitor reads, and what it never passes on, is under
[The Agent Monitor](../promises-and-limits.md#the-agent-monitor).

## Activity

Activity lists every change an agent or a routine made in the space, one line each, newest first:
when, which agent, what it touched, and what it did, such as "added to Garden", "logged progress"
or "run finished". Most things named are links to them. A line says that a text changed, not what it
says now: open the task to read it.

New lines arrive as agents work, without moving the line you are reading. Older ones load as you
scroll down.

Today's **Changes** shows a few of the tasks agents changed this week. See
[Today and the other views](./views.md).
