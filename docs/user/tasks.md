# Work on a task

Click a task's title to open it in a window over the view. Esc closes it. The arrows at the top of
the window, or `j` and `k`, go to the next and the previous task in the list under the window, and
Back still closes it. To keep a task open beside the list instead, see
[Keep work beside the list](./side-panel.md).
Drag either side edge of the window to make it narrower or wider: every window opens at that
width from then on, in this browser. Double-click the edge for the usual width.

Right-click a task or a routine in a list to change its status or priority, star it, copy its link
or move it to the Trash without opening it.

A reference such as M-14 in a description, a note, a page or an agent's words is a link to that
task, page or routine when this space holds it, and shows its title when you point at it. Another
system's key of the same shape, such as PROJ-14, stays text. A link to a task, a page, a routine or
a project of this space, pasted in, opens it in TTasks the same way and shows its reference, or the
project's name. A link to anywhere else opens in a new browser tab.

## What a task holds

- **Title**: click it to correct it.
- **Brief**: one line on what the task is as it stands now, so you and an agent can tell at a
  glance whether to read on.
- **Description**: what deserves more words. A screenshot or another picture can stand in it:
  see [Pictures in a text](#pictures-in-a-text). Once it was rewritten, rest the pointer on it for
  **Versions** beside its pen: who changed it, when and why; once it was emptied, **Versions**
  stands beside Add. **Changes** puts what one change did in its place: the words it wrote
  underlined, the words it replaced struck through. **Show** puts an earlier version in its place,
  and **Restore** writes it back, which Undo takes back. Esc returns to the current words.
- **Subtasks**: smaller tasks under the task, each checked off by itself.
- **Knowledge**: the pages and sources that belong to this task. **+ Page** writes a new page.
- **Updates**: everything on the task, oldest first: who made it, your notes, what agents logged,
  and the agent sessions and runs on it. A short line says who changed the title, the brief or
  the description, added a source or a page, or moved it, and when; changes one after another by
  the same person or agent share a line.

Under the title, a row of chips holds the task's details: status, priority, effort, due date and
folder. Click one to change it; the folder's opens the folder window, where **No folder** clears a
folder of the task's own. Rest the pointer on a chip to see what it holds. Right-click a chip, or
press Shift+F10 on it, to clear it (**No priority**, **No effort**, **No date**, **No folder**) or
for what belongs to it: **Effort levels…** on the effort, and **Copy path** and **Open folder** on
the folder. The path at the top of the window names the project the task is in; click the task's reference at its
end, such as M-14, to move it to another project.

## Effort levels

An effort level sizes a task, so quick work is easy to find, and your agents size tasks with the
same levels. A space starts with XS, S, M, L and XL. **Settings** > **Effort levels**, or **Effort
levels…** on a task's effort, renames them in your own words, sets each one's typical time and
what belongs on it, and adds, moves or removes a level.

## Notes

Type in **Add a note or ask an agent** at the foot of the window and press Enter to save it as
a note. Agents that work on the task read your notes, so a note is also how you tell them
something. A note has a pen to correct it and a bin to take it back.

A note can carry files, such as a screenshot, of up to 25 MB each. Paste one into the box, drop
it on the box, or pick it with the paperclip (**Add a file**). A pasted file stands where you
pasted it, as a chip with its name and size, and every file shows as a small tile above the text,
with a cross to take it out. A file uploads at once. Enter empties the box straight away: the note
waits above it with its files until they are there, even when you close the window, and a file
that did not upload says why, with **Try again**. **Run** waits for the files with your words in
the box. The box keeps your words and files when you close the window or reload.

From a terminal:

```sh
ttasks note M-14 "The export, as the clinic sees it" --files screenshot.png
```

An agent that works on the task reads the note's files, and attaches its own the same way.

In the window, a note shows a picture where its text names it, and each other picture as a small
preview under it: click one to see it large, and to save it. Any other file shows its name and size: click it to save it. A Markdown file, a text file
or a picture can also be read in the side panel, beside your work: see
[Keep work beside the list](./side-panel.md).

## Pictures in a text

The description of a task, a routine, a project or the space, a new task's or routine's
description, and a page can hold pictures (PNG, JPEG, GIF or WebP) of up to 25 MB each. While you
write, paste one, drop it on the box, or pick it with the picture button beside **Preview**. It
uploads at once and stands in the words where you put it, as `![its name](attachment:1)`: change
the name in brackets to say what it shows, or delete the line to take it out. The text saves once its pictures are there. Saved, each
stands where the text places it at a calm size: click it to see it large, and to save it.

An agent that reads the text reads where each picture stands, and can open it.

With an agent app set up, **Open** at the top of the window opens the task in it, and **Run**
beside the field hands what you typed to an agent that works in the background. See
[Hand a task to an agent](./open-in-an-agent.md).

## Check it off

Click the circle in front of the task, in a list or in its window. It leaves the list at once,
and a message with **Undo** appears. When the task still has open subtasks, TTasks asks whether
to finish **This task only** or **This task and all its subtasks**.

Finished tasks are in Completed. **Reopen** beside the status in a finished task's window brings it
back.

## Undo and Redo

Ctrl+Z takes back your last change, and Ctrl+Shift+Z or Ctrl+Y makes it again; the message after a
check-off, a move or new words has **Undo** too.
Which changes Undo reaches is under
[Undo, history and the Trash](../promises-and-limits.md#undo-history-and-the-trash).

## The Trash

To remove a task you no longer want, press Delete on its row, or choose **Move to Trash** in the
`...` menu of its window. To bring it back, open the Trash under **More** in the side menu, and
press **Restore**.
