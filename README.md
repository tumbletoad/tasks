<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/brand/icons/wordmark-paper.svg">
    <img src="packages/brand/icons/wordmark-ink.svg" alt="TTasks" height="64">
  </picture>
</h1>

TTasks is an agent-first task app. It is a calm task list that agents keep up to date, a library of what is known about the work that agents keep current, and a launch pad that sends each task to the right agent app, in the right folder, with the right account.

A space is one tree of projects and tasks, and knowledge pages, sources and notes can sit at any level of it, so what one task learned is found by the next. An agent that opens a task is handed what is known above it. [The product vision](VISION.md) describes the experience we are building toward.

## Status

In development, with no release yet: you build and run it from source. [The docs](docs/user/README.md) describe what it does today and [how it will install](docs/user/install.md); [the plan](docs/planning/PLAN.md) holds what comes next. CI checks every change on Ubuntu 24.04, Windows and macOS.

## Build and check

You need [pnpm](https://pnpm.io) 12.18.0. pnpm downloads and verifies the pinned Node 26.13.1 itself, so no system Node is needed. Run every command through pnpm.

`pnpm verify` also needs `gpgv`, which checks the Node releasers' signature in the build tests. Ubuntu ships it, and on Windows the copy in Git for Windows is used. On Windows the tests build the C launchers, which needs Visual Studio 2022 or its Build Tools with the x64 C++ tools and a Windows 10 or 11 SDK (`packages/launcher-win/README.md`).

```sh
pnpm install
pnpm verify
```

| Command | Does |
|---|---|
| `pnpm verify` | The one check: generated-file freshness, typecheck, lint, dependency rules, the test IDs and the tests |
| `pnpm e2e` | The browser tests against a real service, in Chromium and Firefox (`--project` picks one). Needs `pnpm exec playwright install chromium firefox` once. Not part of `pnpm verify` |
| `pnpm gen` | Regenerates `packages/contracts/generated/` and the generated docs |
| `pnpm ttasks <args>` | Runs the CLI from source. `pnpm ttasks serve` serves the page from `packages/web/dist` once `pnpm build:web` has built it |
| `pnpm seed --out <folder>` | Builds the sample space from fixture data |
| `pnpm crash --minutes <n>` | Crash-injection harness |
| `pnpm build:web` | Builds the browser page into `packages/web/dist` |
| `pnpm build` | Version folder, archive and `SHA256SUMS` in `dist/` (needs the network). `--sign test` signs with a throwaway key and writes test install scripts |
| `pnpm smoke --dist <folder> --work <new folder>` | Installs a test-signed build into a separate root through each signature verifier and checks that tampered downloads are refused |
| `pnpm ids [text]` | Every test by its ID, file and title. `--write` adds the IDs the tests carry to `tests/ids.txt` |
| `pnpm accept <build\|smoke> --installed <root>` | The tests that run against a built version folder or an install root |
| `pnpm release` | Release key and signing (`keygen`, `sign`), for the holder of the release key. A release itself is made by its version tag: `.github/workflows/release.yml` |
| `pnpm node-version` | Prints the Node version pnpm runs the project with |

## Where things live

- [`VISION.md`](VISION.md): the intended experience, mood and character.
- [`docs/planning/PLAN.md`](docs/planning/PLAN.md): what is not built yet, in the order it comes.
- [`docs/user/`](docs/user/README.md): the docs for the person who uses TTasks.
- [`docs/promises-and-limits.md`](docs/promises-and-limits.md): what a person can count on, and where the protection stops.
- [`docs/agents/`](docs/agents/): the agent tools and the command line's verbs, generated from `packages/contracts`.
- [`docs/protocol/ttasks-local-1.md`](docs/protocol/ttasks-local-1.md): the local protocol between the service and its clients.
- [`skills/`](skills/): the skills TTasks gives agents.
- [`AGENTS.md`](AGENTS.md): how to work on the code, for people and coding agents alike.

## Licence

TTasks is source-available under the Sustainable Use License 1.0. You may use it and change it for your own internal business purposes and for personal or non-commercial use, and you may run it yourself. You may pass it on only free of charge and for non-commercial purposes: selling it, or offering it to others as a paid product or service, is not allowed. [`LICENSE`](LICENSE) holds the terms, and they are what counts. [`NOTICE`](NOTICE) says which earlier versions remain under the Apache License 2.0.

Contributions are welcome. Before a first contribution is merged, you are asked to agree that the project may license it under these and other terms.
