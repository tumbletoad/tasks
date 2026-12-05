# @ttasks/launcher-win

TTasks's Windows programs, in C, built with MSVC by `src/build.ts`. Each source's header says
what it does; this page holds how to build them and the trust they rest on.

| Program | Source | What it is |
|---|---|---|
| `ttasks.exe` | `src/launcher.c` | The console launcher: runs Node once inside a kill-on-close job and returns its exit code |
| `ttasksw.exe` | `src/launcher.c` (`TTASKS_GUI`) | The same without a console window. With no arguments it supervises `ttasks serve` |
| `ttasks-run.exe` | `src/run.c` | Holds one background run's job object, driven by `@ttasks/runs` |

## Building

```
pnpm exec node packages/launcher-win/src/build.ts [--out <dir>] [--test-hooks]
```

Windows only. It needs Visual Studio 2022 or its Build Tools, with the x64 C++ tools and a
Windows 10 or 11 SDK. The output goes to `packages/launcher-win/dist/` (git-ignored), and
`@ttasks/launcher-win/build` is the same build for the release. The caller's compiler and
linker variables (`CL`, `_CL_`, `LINK`, `_LINK_` and the search paths) never reach the tools.

`--test-hooks` builds the variant only this package's tests use: it can fail a job step, shorten
the supervisor's time unit and trace its decisions. Every release build fails, and deletes its
binaries, when a hook's name is in them.

The tests run on Windows in `pnpm verify` and are skipped elsewhere. They build the programs in
a temporary folder and never touch a real install, the registry or `PATH`.

## Trust assumptions

A launcher picks which runtime and which bundle to run. It rests on these assumptions; where
one does not hold, the launcher does not protect.

1. **The install belongs to the user.** A process that runs as the same user can replace any file
   in the install, so the launchers do not defend against it, nor against a swap between a check
   and its use. An install root that other users can write to is not covered.
2. **The install is where the launcher sits.** Every path comes from the launcher's own location,
   never from the working directory or `PATH`. `<root>\current` is the only data it reads, and
   its strict form lets it name only a folder directly under `versions`.
3. **No links below the root.** The folders and files it runs from must not be links or
   junctions, so the runtime and the bundle are always inside the install. Links above the root
   are allowed.
4. **Node's and OpenSSL's start-up settings never come from the caller.** The launcher removes
   every `NODE_` variable but `NODE_EXTRA_CA_CERTS`, and OpenSSL's loader settings, because Node
   reads them before TTasks runs any code. The proxy and `SSL_CERT_` variables pass: they select
   data, not code. The machine's own OpenSSL configuration is still read, as an administrator's
   choice; one that loads a provider by a bare name lets a standard user supply that module.
5. **The command line is never interpreted,** DLLs load from System32 only, and Node inherits
   only the standard handles.
6. **The job fails closed:** `ttasks.exe` never runs Node outside its job.

## Limits

The install root may be at most 168 characters long. The launchers have no `longPathAware`
manifest, so their paths stop at 259 characters, and the longest one below the root is 91.
