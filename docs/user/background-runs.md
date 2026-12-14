# Let an agent work in the background

A background run hands a task to an agent that works on it alone, in the task's folder, while you do
something else. Its answer comes back to the task's updates. Claude Code and Codex can run in
the background, once Open is set up for them: see [Connect your agent apps](./agents.md).

A run has full access unless you give it less: the agent does what it decides without asking you,
also when you keep the same app on a shorter leash in your own sessions. **Edits only** lets it
change files in the task's folder, and do anything else only as the app's own setup allows.
**Read only** changes no file. A Claude Code run reads and searches files but runs no commands,
whatever your own setup allows. A Codex run may run commands, in a sandbox that lets them read and
change nothing. A Claude Code run stops at a step its access does not allow and asks you; a Codex
run is refused the step and carries on.

## Start a run

1. Open the task's window.
2. Type what you want done in **Add a note or ask an agent**. Left empty, the agent works on the
   task as it stands.
3. Press **Run** beside the field. Ctrl+Enter runs what you typed; with the field empty it starts
   nothing, so a run on the whole task is always the button's.

The chip beside **Run** names the agent, its model and its reasoning, and **Edits only** or **Read
only** when the run has less than full access. Click it to choose the app, the model and its level
of reasoning, Fast and Ultracode where the model offers them, and what the run may do. **Default
model** and **Default** leave the choice to the app, without Fast or Ultracode. A model you
switched off under [Models](./agents.md#choose-the-models-it-offers) is not listed. Your choice is
kept with the task in this browser, as a draft is, until a run takes it.

Until you choose, Run uses the app, model, level, options and access the task's last run used, else
those of the space's last run that was not a routine's. A model or an option the app no longer
offers falls back to its default. A finished task runs nothing: **Reopen** it beside its status
first. A project's screen and the space's Library have **Run** too: the agent works through what is
under it. From a terminal, `ttasks run <task> "what to do"` starts one, `--model` and `--effort`
choose the model and its effort level as the app names them, and `--wait` prints its answer.
`--fast` asks for the app's faster service, on a model that has it, which uses more of your plan,
and `--no-fast` for the standard one; `--ultracode` lets Claude Code plan the work as workflows of
agents; `--access auto-edit` or `--access read-only` narrows what it may do.

## While it works

The task's updates say the agent is working, and it goes on when you close the page. When the
agent has said nothing for a while, they say for how long. **Stop** ends the agent and what it
started. A task's run also shows in the Agents view; a project's run shows on the project's screen,
and the space's in its Library.

At most three runs work at once, two for each agent app entry and one per task; the others wait
their turn. The `[runs]` table in `machine.toml` changes that (`at_once`, `per_instance`,
`per_task`), and `max_minutes` and `max_quiet_minutes` stop a run that takes too long. Without them,
no time limit ends a run.

## When it ends

The run's answer shows in the task's updates, under a line that names the model it ran on,
and Fast, Ultracode or a narrower access when the run had them. A run that needs you stops with
its question: type your answer under it and press **Reply**, and the agent works on with it in a
new run, with the same model and options, and the narrower of its access and the chip's. When its conversation can be picked up,
**Continue in Claude Code** opens it in a terminal instead; for a run that still works, **Stop and
continue** does both. A run that ended with an error offers **Ask again**: your request goes back
into the prompt bar, after what you typed there, to send with another agent. Files it carried are
not put back: attach them again.

A restart of TTasks's service, also for an update, ends the runs that work. An update waits for
them first.

What a run may do, and what is kept of it, is under
[Background runs](../promises-and-limits.md#background-runs). A routine an agent does starts such a
run at each of its times: see [Routines](./routines.md).
