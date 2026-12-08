# Let an agent work in the background

A background run hands a task to an agent that works on it alone, in the task's folder, while you do
something else. Its answer comes back to the task's notes and log. Claude Code and Codex can run in
the background, once Open is set up for them: see [Connect your agent apps](./agents.md).

A run has full access: the agent does what it decides without asking you, also when you keep the
same app on a shorter leash in your own sessions. To narrow it, set `run_permission` to `auto-edit`
or `read-only` in that app's `[[instance]]` in `~/.ttasks/config/machine.toml`, before you start
the run.

## Start a run

1. Open the task's window.
2. Type what you want done in **Add a note or ask an agent**. Left empty, the agent works on the
   task as it stands.
3. Press **Run** beside Open, or Ctrl+Shift+Enter. Its menu, **Run with another agent**, chooses a
   different app, and under each app the model it works with: **Default model** is the one the app
   picks itself.

Run uses the app and model the task's last run used, else those of the space's last run. A model
the app no longer offers falls back to its default. A project's screen and the space's Library
have **Run** too: the agent works through what is under it. From a terminal,
`ttasks run <task> "what to do"` starts one, `--model` and `--effort` choose the model and its
effort level as the app names them, and `--wait` prints its answer.

## While it works

The task's notes and log say the agent is working, and it goes on when you close the page. When the
agent has said nothing for a while, they say for how long. **Stop** ends the agent and what it
started. A task's run also shows in the Agents view; a project's run shows on the project's screen,
and the space's in its Library.

At most three runs work at once, two for each agent app entry and one per task; the others wait
their turn. The `[runs]` table in `machine.toml` changes that (`at_once`, `per_instance`,
`per_task`), and `max_minutes` and `max_quiet_minutes` stop a run that takes too long. Without them,
no time limit ends a run.

## When it ends

The run's answer shows in the task's notes and log, under a line that names the model it ran on. A run that needs you stops with its question:
type your answer under it and press **Reply**, and the agent works on with it in a new run.
When its conversation can be picked up, **Continue in Claude Code** opens it in a terminal instead;
for a run that still works, **Stop and continue** does both.

A restart of TTasks's service, also for an update, ends the runs that work. An update waits for
them first.

What a run may do, and what is kept of it, is under
[Background runs](../promises-and-limits.md#background-runs). A routine an agent does starts such a
run at each of its times: see [Routines](./routines.md).
