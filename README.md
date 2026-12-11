<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/brand/icons/wordmark-paper.svg">
    <img src="packages/brand/icons/wordmark-ink.svg" alt="TTasks" height="64">
  </picture>
</h1>

TTasks is an agent-first task app. It is a calm task list that agents keep up to date, a library of what is known about the work that agents keep current, and a launch pad that sends each task to the right agent app, in the right folder, with the right account.

A space is one tree of projects and tasks, and knowledge pages, sources and notes can sit at any level of it, so what one task learned is found by the next. An agent that opens a task is handed what is known above it. [The product vision](VISION.md) describes the experience we are building toward.

## Status

In development, with no release yet: you build and run it from source. [The docs](docs/user/README.md) describe what it does today and [how it will install](docs/user/install.md); [the plan](docs/PLAN.md) holds what comes next. CI tests every change on Ubuntu 24.04 and Windows before it merges, then in full on Windows and macOS.

## Build and check

You need [pnpm](https://pnpm.io) 12.18.0. pnpm downloads and verifies the pinned Node 26.13.1 itself, so no system Node is needed. Run every command through pnpm.

`pnpm verify` also needs `gpgv`, which checks the Node releasers' signature in the build tests. Ubuntu ships it, and on Windows the copy in Git for Windows is used. On Windows the tests build the C launchers, which needs Visual Studio 2022 or its Build Tools with the x64 C++ tools and a Windows 10 or 11 SDK (`packages/launcher-win/README.md`).

```sh
pnpm install
pnpm verify
```

To see TTasks from source, build the page and run the service, then open it from a second terminal: a browser tab on `127.0.0.1` opens, already signed in.

```sh
pnpm build:web
pnpm ttasks serve
pnpm ttasks open --browser
```

The other commands are in `package.json`.

## Spaces to try it on

Three spaces come with TTasks, none of them a person's own work:

- **The tutorial**: steps a person follows to learn TTasks, agents at work included. Every release carries it: the first opening offers it, and the space menu makes it any time ([`tutorial-steps.ts`](packages/service/src/hub/tutorial-steps.ts)).
- **The demo**: Maren's week as an independent developer, written by hand, with projects under projects, pages, agents' runs, a question waiting and four routines, two of them an agent's. The site's pictures are taken from it.
- **The test sample**: Mira's work, generated from a seed at any size up to 2,000 tasks, with the awkward rows tests need.

The demo and the sample never go into a release. With the service running, `pnpm seed --out <folder>` makes both as this computer's, dated around today, in `<folder>/maren` and `<folder>/mira` (`--seed` and `--tasks` size the sample); `pnpm ttasks space open <folder>/maren` opens one. A test build's install script makes both with `--sample` (`-Sample` on Windows), and the window offers them under "Found on this computer".

## More to read

- [`docs/promises-and-limits.md`](docs/promises-and-limits.md): what a person can count on, and where the protection stops.
- [`skills/`](skills/): the skills TTasks gives agents.
- [`AGENTS.md`](AGENTS.md): how to work on the code and which commands to run, for people and coding agents alike.

## Licence

TTasks is source-available under the Sustainable Use License 1.0. You may use it and change it for your own internal business purposes and for personal or non-commercial use, and you may run it yourself. You may pass it on only free of charge and for non-commercial purposes: selling it, or offering it to others as a paid product or service, is not allowed. [`LICENSE`](LICENSE) holds the terms, and they are what counts. [`NOTICE`](NOTICE) says which earlier versions remain under the Apache License 2.0.

Contributions are welcome. Before a first contribution is merged, you are asked to agree that the project may license it under these and other terms.
