# Update or remove TTasks

## Update

TTasks looks for a new release every six hours and installs nothing by itself. When one is out,
the side menu says so; it leads to Settings > About, where **Update to** *version* installs
it. While background runs work, it says so first and offers **Update when it has finished**: that
waits up to 15 minutes, and calls the update off if they still work, stopping none.

From a terminal:

```sh
ttasks update --check
ttasks update
```

The first only says whether a newer release is out. The second downloads it, checks its signature,
and asks once before it restarts TTasks's service. Runs still working get up to 15 minutes, and
then it asks whether to stop them or give the update up.

An update ends by saying whether your spaces opened. It names each one that is not usable, and
the way back. Your agent apps keep the TTasks tools: an agent session that was open during the
update gets them once you start it again, and Claude Desktop once you quit it fully and start it.
If Claude Desktop put its old settings back meanwhile, the next start of TTasks or **Apply** in
Settings > Agent apps mends them.

**Look for new versions** in Settings > About turns the six-hourly look off; **Check now** looks
once. For a computer without a network, download its archive, `SHA256SUMS` and `SHA256SUMS.sig`
from the same release into one folder, and run:

```sh
ttasks update --from <archive>
```

## Go back

```sh
ttasks update --rollback
```

This goes back to the version before the last update. An update that was cut off is finished or
undone when the service starts again, or by `ttasks update --repair`; `ttasks version` then says
which version you have.

## Mend TTasks

When `ttasks doctor` or the Agents page says a part of TTasks is missing or does not fit, such as
its Agent Monitor, run the [one-line install](./install.md#install) again. If it says the version
is already there but is not the signed release, do what it says and run it once more.

## Remove TTasks

Choose how much goes before you start: once TTasks is removed, the `ttasks` command is gone too.

```sh
ttasks uninstall
ttasks uninstall --delete-settings
ttasks uninstall --delete-data
```

The first removes the program with its Agent Monitor and its command, the window, the service,
and TTasks's entries in your agent apps and your apps (on Windows the Start menu, Path and
Settings > Apps entries; on macOS TTasks in `~/Applications` and the line it added to
`~/.zprofile`). It keeps all your data: settings, skills, spaces and backups.

The second also removes TTasks's settings and working files (`config/`, `state/` and `cache/` in
`~/.ttasks`). It keeps your skills, the agent work folders that hold files, this computer's
identity, your spaces and their backups.

The third also removes your skills, the agent work folders, each space in `~/.ttasks/spaces` and
that space's backups in `~/.ttasks-backups`. Its backups in a folder you chose stay, and are named.
Anything else you put in `~/.ttasks` is named, not deleted.

Whichever you choose, a space in a folder elsewhere stays with its backups. Each command names
what it will remove and asks once. On Windows, uninstalling TTasks in Settings > Apps is the plain
`ttasks uninstall`.

What an update tries before it changes anything, how it goes back, and what the uninstall promises
is under
[Installing, updating and uninstalling](../promises-and-limits.md#installing-updating-and-uninstalling).
