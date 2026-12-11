# Routines

A routine is a task that comes back on a schedule: water the plants every Saturday, send the
invoices on the last working day of the month. You check it off each time, and it shows again
at its next time.

## Make a routine

The quickest way is the [quick add](./add-tasks.md#the-quick-add): write the task and its
schedule, and press Enter.

```text
Water the plants every saturday #garden
```

A schedule there starts with `every`, `each`, `daily`, `weekly`, `monthly`, `yearly` or
`weekdays`, and the chip under the field reads it back before you press Enter.

**New routine**, under the lists of the Routines view and at the foot of a project's tasks, opens a
window laid out as a new task's. From a project, the routine goes in that project. Write its title
and its schedule, which is read back under it as you type. Enter adds it.
The window keeps your draft if you leave it, until you press **Add routine** or **Discard**. You can
also turn a task you already have into a routine: open its Due date and choose **Repeat…**.

Schedules TTasks understands include:

```text
every saturday
every 2 weeks on monday
weekdays at 7
every day at 8:30
every month on the 1st
the first monday of every month
the last working day of every month
every year on 14 march
```

## Each time

A routine you do shows on Today under **Routines** in the week before its day, and stays there
until you do it; an agent's routine shows there only when it needs you. Check it off, or press **Skip** to let this time pass.

The Routines view lists every routine: **Due**, **Coming**, **Paused**, and those finished for
good. A routine's window is laid out as a task's: the first chip under its title says **Active**
or **Paused**, and choosing the other pauses it or starts it again. **Finish routine…** in its
`...` menu stops it coming back; its times done stay with it in Completed. **Stop repeating**, in the same menu, makes it a plain task again.

## A routine an agent does

When an agent app is set up for background runs, the new routine's window has a **Who does it**
chip. Choose **An agent** and write what it does each time, such as "Read my new mail and add a
task for what needs me". The chip beside it chooses the agent, its model and reasoning, Fast and Ultracode, and
what its runs may do, as the chip beside [Run](./background-runs.md) does: a small model for a
routine that runs every day costs less of your plan. At each time TTasks starts that agent on it
in the background, and **Run now** starts it at once, both with that choice. The routine's window
has the same chip, and a change holds from the next run.

**Refresh**, the circular arrows beside New task, is such a routine for your space's own agent, and
needs Claude Code or Codex set up first. The first press makes it and the next one runs it. Its
window shows the words the agent gets, and you can change them.

When a routine's time counts as done, and what happens to times missed while the computer was
off, is under
[Routines](../promises-and-limits.md#routines).
