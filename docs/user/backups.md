# Backups and restore

TTasks backs up each space that is open for changes once a day, by itself. This page is for the
day you want a backup of your own, or want to go back.

You make backups, choose where they go and delete them in **Settings > Backups**, and restore them
in a terminal, in your own session: an agent can do none of these.

## Where backups are

Backups go to `~/.ttasks-backups`, beside TTasks's own folder, in a folder for each space.
`ttasks doctor` says when the last backup failed.

To keep them on another drive, press the backups folder in **Settings > Backups** and choose
another, or press a space's folder there to give it a folder of its own. TTasks makes a backup into
the new folder first, to check that it works. Backups already made stay where they are: the page
says whether it still lists them. A right click on a folder copies its path, opens it, or goes
back.

**Settings > Backups** lists every backup TTasks finds, by space, in its own folder, the one you
chose and each space's own, also those of a space you removed. "Checked by a restore" marks the
newest backup whose trial restore passed; "Incomplete" one whose files are not whole. Tick backups
to delete them. The files attached to notes stay in the folder, unless you delete all the backups
of a removed space, or of a space whose backups now go elsewhere, with the bin at the end of the
folder's path.

`ttasks space backups` lists a space's backups in each folder, newest first: when each was made,
its kind, the size of its file, its state and its name. `ttasks space backups --all` lists every
space's, also those of a space you removed, under its name or, once TTasks no longer knows the
name, its ID.

## Make a backup now

Press **Back up now** beside a space in **Settings > Backups**, or in a terminal run:

```sh
ttasks space backup
```

Either makes a backup of the space and tries a restore of it. Do this before a change you are
unsure about, such as letting an agent reorganise a whole project, or when the space switcher says
the daily backup failed: its note offers **Back up now** too.

To keep a copy off this computer, run `ttasks space export`. It writes one file into the space's
`exports/` folder: copy that file to a drive or a place you trust. Backups keep the files attached
to notes in their folder beside the backup files, so to carry backups elsewhere, copy the space's
backups folder as a whole.

## Use an export on another computer

With TTasks installed there, restore the file into a new folder, and claim the copy to work in it:

```sh
ttasks space restore <file> --to ~/.ttasks/spaces/<name>
ttasks space claim ~/.ttasks/spaces/<name>
```

## Look inside an older backup

Try **Activity**, a text's **Versions** or the **Trash** first.

```sh
ttasks space restore latest --to restored-space
```

This restores the newest backup that restores well, from any of the space's backups folders, into
a new folder, `restored-space` in the folder you are in, as a read-only copy; your space is not
touched. Give a backup's name from
`ttasks space backups` instead of `latest` to choose an older one.

Only one copy of a space is open at a time, so the copy stays closed while your space is open.
To look inside it, run the two commands the restore prints: the first closes your space, the
second opens the copy. To go back, choose **Close** beside the copy in the space menu: the page
then offers your space under **Found on this computer** when it is in `~/.ttasks/spaces/`, and
**I already have a space** opens it from any other folder. From the command line:

```sh
ttasks space close ./restored-space
ttasks space open <your space's folder>
```

`ttasks space list` shows your space's folder.

## Go back to a backup

```sh
ttasks space restore <backup> --in-place
```

This replaces your space with the backup. The space as it was is kept beside it, in its own
folder. When neither the backup nor your space holds a file a note attaches, the restore names it
and stops; add `--without-missing-files` to restore every task and note without those files.

## When a space's file is damaged

A disk fault can damage a space's database file. TTasks checks the file each time it opens a space,
and again when a read or a backup meets damage. A damaged space says so on its page, in
`ttasks space list` and in `ttasks doctor`. Nothing more is written into it, and its existing
backups are kept.

To bring it back, choose **Restore** on its page, or run:

```sh
ttasks space restore latest --in-place <space>
```

It first makes a new backup of everything the file still holds, and takes it when TTasks finds
nothing missing in it. Otherwise it takes the newest backup of this copy that restores, and says
which. Changes made after that backup are not in it, so to keep what can still be read of them, run
`ttasks space rescue <space>` first. When no backup of this copy restores, it changes nothing, and
`ttasks space rescue <space>` writes out what can still be read. The page asks before it restores,
and names the backup's date, or says it was made just now. The damaged folder is kept beside the
space.

## When a space does not open

The page says why, and what to do. When nothing else works,
`ttasks space rescue` writes every row it can still read into the space's `exchange/rescued/`
folder, with the attached files it can still read in a folder beside them, and names each file it
could not copy.

What is kept and for how long, and where the protection of a backup stops, is under
[Backups, exports, restore and upgrades](../promises-and-limits.md#backups-exports-restore-and-upgrades).
