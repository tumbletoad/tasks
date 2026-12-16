# Where your data is

Everything you keep in TTasks is on your own computer, in a space folder you can see. TTasks has
no account and no server of its own.

## Your space

A space is one folder. You chose it when you made the space; unless you changed it, it is in
`~/.ttasks/spaces/`, named after the space. `ttasks space list` shows each space's folder.

Inside it, `space.db` holds your tasks, projects, pages, notes and the history of every change.
Leave the folder where it is while TTasks runs, and keep it out of a folder that a sync service
such as OneDrive or Dropbox copies. Why, and how TTasks treats such a folder, is under
[Your spaces on this computer](../promises-and-limits.md#your-spaces-on-this-computer).

To move a space, close it, move its folder, and choose **Open folder** for where it is now. A
space moved without closing it first stays in the space menu under its earlier folder: choose **Open
folder** for the new place first, then **Forget** takes the earlier entry off the list. Forgetting
your default space makes the first of your other open spaces the default.

The name at the top of the side menu switches between your spaces. Its menu has **New space**,
**Open folder** for a space folder you already have, and **Make default** for the space a new
window opens and an agent you start yourself works in. Your first own space is the default until
you choose another.

## The readable files

Each space keeps its tree as Markdown files in its `view/` folder: a folder for each project and
a file for each task, with pages and sources beside them. Read them in a file manager or an
editor, or point an agent without the tools at them.

They are a copy for reading, not where your tasks are stored. A file you change there is not
read back: TTasks moves it to the space's `rescued/` folder the next time it writes that file.
Change your tasks in TTasks, or through an agent with the tools. Settings > Readable files has
**Refresh the readable files**, which also gives renamed projects' folders their new names.

## TTasks's own folder

`~/.ttasks` (`%USERPROFILE%\.ttasks` on Windows) holds what TTasks knows about this computer:

- `config/machine.toml`: this computer's settings, such as your agent apps and the folder of
  each space;
- `skills/`: your own versions of the skills agents follow, once you make one;
- `spaces/`: your spaces, unless you put them elsewhere.

Backups sit beside it, in `~/.ttasks-backups`, unless you choose another folder in
**Settings > Backups**. See [Backups and restore](./backups.md).

## A space from another computer

On the old computer, close the space first: **Close** beside it in the space menu, or
`ttasks space close <space>`. A copy of an open space can miss its latest changes. Copy the whole folder to this computer, then choose **Open
folder** in the space menu, or **I already have a space** on a first start. TTasks says the space
was used last on another computer and offers **Use it on this computer**.

What leaves your computer, and when, is under
[Privacy](../promises-and-limits.md#privacy).
