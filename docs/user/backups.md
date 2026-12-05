# Backups and restore

TTasks backs up each open space once a day by itself. You do not have to do anything for that. This
page is for the day you want a backup of your own, or want to go back.

Backups and restores run from a terminal, in your own session: an agent cannot run them.

## Where backups are

Backups go to `~/.ttasks-backups`, beside TTasks's own folder, in a folder for each space.
`ttasks space list` names each space's backups folder, and `ttasks doctor` says when the last
backup failed.

`ttasks space backups` lists a space's backups, each with its state and size.

## Make a backup now

```sh
ttasks space backup
```

It makes a backup of your space and tries a restore of it. Do this before a change you are
unsure about, such as letting an agent reorganise a whole project.

To keep a copy off this computer, run `ttasks space export`. It writes one file into the space's
`exports/` folder: copy that file to a drive or a place you trust.

## Look inside an older backup

```sh
ttasks space restore latest --to restored-space
```

This restores the newest backup that restores well into a new folder, `restored-space` in the
folder you are in. TTasks lists it beside your space as a read-only copy, to look inside; your
space is not touched. Give a backup's name from `ttasks space backups` instead of `latest` to
choose an older one.

## Go back to a backup

```sh
ttasks space restore <backup> --in-place
```

This replaces your space with the backup. The space as it was is kept beside it, in its own
folder.

## When a space does not open

The page says why, and offers the one button that gets it out. When nothing else works,
`ttasks space rescue` writes every row it can still read into the space's `exchange/rescued/`
folder.

What is kept and for how long, and where the protection of a backup stops, is under
[Backups, exports, restore and upgrades](https://github.com/tumbletoad/tasks/blob/main/docs/promises-and-limits.md#backups-exports-restore-and-upgrades).
