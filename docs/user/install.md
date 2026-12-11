# Install TTasks

TTasks installs for your own account, without administrator rights, with one line in a
terminal. It runs on Linux (x64 and Arm64, with glibc), on Windows (x64) and on a Mac with Apple
silicon; an Intel Mac is not supported.

## Install

On Linux, or in Terminal on a Mac:

```sh
curl -fsSL https://github.com/tumbletoad/tasks/releases/latest/download/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://github.com/tumbletoad/tasks/releases/latest/download/install.ps1 | iex
```

The installer changes nothing when a check fails. When it is done, it names what it checked, the
release's signature and every file, and what it put where:

- the program in `~/.local/share/ttasks`, and the `ttasks` command in `~/.local/bin` (on Windows
  under `%USERPROFILE%`, with one entry added to your Path);
- TTasks in your apps: on Linux in your desktop's app menu, on a Mac in `~/Applications`, and on
  Windows in the Start menu and under Settings > Apps;
- TTasks's service, which starts each time you sign in;
- your data in `~/.ttasks`, and its backups in `~/.ttasks-backups`.

If a terminal cannot find `ttasks` yet, type the path the installer prints. On Windows a new
terminal finds it, and on a Mac a new terminal with zsh, the Mac's own shell; on Linux, on most
systems, your next sign-in does.

## Your first start

A first install ends with TTasks open in its window. Later, open it from your apps or the
Start menu, or run `ttasks open`. `ttasks open --browser` opens the same page in your browser
instead.

The first opening takes four short steps:

1. **Welcome.** Press **Get started**. If you already have a space's folder, such as one copied
   from another computer, press **I already have a space** and choose it. An export or a backup
   becomes a space through a restore: see [Backups and restore](./backups.md).
2. **Name your space.** A space holds your tasks and what you learn doing them. A short name
   works best, such as Work or Home. TTasks proposes the prefix of your task numbers (W-1, W-2
   and on) and a folder for the space; **Choose another prefix or folder** changes them.
3. **Hand tasks to your agents.** TTasks lists the agent apps it found on this computer. Turn on
   the ones you use, or press **Skip for now**. Nothing is written into an app before you press
   the button. [Connect your agent apps](./agents.md) explains what this does.
4. **Choose a look.** System follows your computer's light or dark setting. Washi is light and
   Sumi is dark.

Then you are in your Inbox, ready for a first task. [Add a task](./add-tasks.md) shows how.

## The tutorial

When this computer has no space of yours yet, TTasks recommends its tutorial at the end of the first
start: a space of its own, called Tutorial, where each task is a step to follow, from adding a task
to letting an agent work in the background. It takes about half an hour, and nothing in it is at
stake. **Start the tutorial** opens it, and **Skip it and go to your list** goes to your Inbox.
When the computer has a space of yours already, a line under the look offers it instead. The
tutorial, and the sample and demo of a test build, are not spaces of yours.

Whenever you want it later, choose **Tutorial** in the space menu, at the top of the side menu.
What you do in the tutorial stays: you close it as any space, in the same menu, and **Tutorial**
then opens it again as you left it.

## Later

To update TTasks, go back to an earlier version or remove it, see
[Update or remove TTasks](./update-and-remove.md).

What the install promises, and its limits on Windows and macOS, is under
[Installing, updating and uninstalling](../promises-and-limits.md#installing-updating-and-uninstalling).
