# Update or remove TTasks

## Update

TTasks looks for a new release every six hours and installs nothing by itself. When one is out,
the side menu says so; it leads to Settings > About, where **Update to** *version* installs
it. While a background run works, the button reads **Update when it has finished**, and
waits for up to 15 minutes.

From a terminal:

```sh
ttasks update --check
ttasks update
```

The first only says whether a newer release is out. The second downloads it, checks its signature,
and asks once before it restarts TTasks's service. Runs still working get up to 15 minutes, and
then it asks whether to stop them or give the update up.

An update ends by saying how each of your spaces opened. When one is not usable, it names it and
the way back.

**Look for new versions** in Settings > About turns the six-hourly look off; **Check now** looks
once. For a computer without a network, `ttasks update --from <archive>` takes a release archive
you downloaded.

## Go back

```sh
ttasks update --rollback
```

This goes back to the version before the last update. `ttasks update --repair` finishes an update
that was cut off.

What an update tries before it changes anything, and how it goes back, is under
[Installing, updating and uninstalling](../promises-and-limits.md#installing-updating-and-uninstalling).

## Remove TTasks

```sh
ttasks uninstall
```

It names everything it will remove and asks once. Then, in this order, it takes TTasks's entries
out of your agent apps, closes the window, stops the service so it no longer starts when you sign
in, removes TTasks from your apps (on Windows the Start menu entry, its Path entry and its entry in
Settings > Apps), and removes the program. On Windows, uninstalling TTasks in Settings > Apps
does the same.

Your spaces, their backups and your skills stay, and it says where they are. To take more with it:

- `ttasks uninstall --delete-settings` also deletes TTasks's settings and what it knows of this
  computer;
- `ttasks uninstall --delete-data` also deletes your spaces and their backups.

Each names what goes and asks first. A space you keep elsewhere than TTasks's own `spaces` folder
is never touched.
