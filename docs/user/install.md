# Install TTasks

TTasks installs for your own account, without administrator rights, with one line in a
terminal. It runs on Linux (x64 and Arm, with glibc) and on Windows (x64). macOS is not there yet.

## Install

On Linux, in a terminal:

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
- TTasks in your apps, or in the Start menu and under Settings > Apps on Windows;
- TTasks's service, which starts each time you sign in;
- your data in `~/.ttasks`, and its backups in `~/.ttasks-backups`.

If a terminal cannot find `ttasks` yet, use the full path the installer prints. On Windows a new
terminal finds it; on Linux, on most systems, your next sign-in does.

## Your first start

A first install ends with TTasks open in its window. Later, open it from your apps or the
Start menu, or run `ttasks open`. `ttasks open --browser` opens the same page in your browser
instead.

The first opening takes four short steps:

1. **Welcome.** Press **Get started**. If you already have a space, from another computer or a
   backup, press **I already have a space** and choose its folder.
2. **Name your space.** A space holds your tasks and what you learn doing them. A short name
   works best, such as Work or Home. TTasks proposes the prefix of your task numbers (W-1, W-2
   and on) and a folder for the space; **Choose another prefix or folder** changes them.
3. **Hand tasks to your agents.** TTasks lists the agent apps it found on this computer. Turn on
   the ones you use, or press **Skip for now**. Nothing is written into an app before you press
   the button. [Connect your agent apps](./agents.md) explains what this does.
4. **Choose a look.** System follows your computer's light or dark setting. Washi is light and
   Sumi is dark.

Then you are in your Inbox, ready for a first task. [Add a task](./add-tasks.md) shows how.

## Update and remove

TTasks looks for a new release every six hours and installs nothing by itself. When one is out, a
button **Update to** *version* appears in Settings > About. From a terminal, `ttasks update` does
the same, and `ttasks update --check` only looks.

`ttasks uninstall` removes the program and its entries, and keeps your spaces and backups. It
names what it removes before it changes anything.

What the install, an update and the uninstall promise, and their limits on Windows, are under
[Installing, updating and
uninstalling](../promises-and-limits.md#installing-updating-and-uninstalling).
