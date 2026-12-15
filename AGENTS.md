# TTasks

An agent-first task app: Node 26 and TypeScript in a pnpm monorepo. These notes are for people
and coding agents alike.

If the git-ignored `local/AGENTS.md` exists, read it first: it holds this checkout's own setup.

## What stands above what
- `VISION.md` is the promise: how the product feels, and what it does and does not do. It never
  says how a thing is built. Where two solutions both work, choose by it. Only the owner
  changes it.
- `AGENTS.md`, this file, holds the rules: how we work and how the repository is kept. It
  changes rarely, and on purpose.
- The code and its tests are the only truth for what is built. Three texts stand beside them:
  - `docs/promises-and-limits.md`: what a person can count on, and where the protection stops.
  - `docs/user/`: the docs for the person who uses TTasks, one short page per question.
  - `docs/PLAN.md`: what is not built yet, in the order it comes. It is a direction,
    never a reason to build or keep something you would not defend.

## How we work
- Finish each feature to the standard of the final product, including design and
  architecture. Keep the scope small. Only an explicit test or experiment requested by the
  owner may be unfinished. Label it as such.
- Fix the cause. A documented workaround is still a defect. If code, a plan, a test or a
  rule gets in the way, change it within scope or propose the improvement in the pull request.
- Protect a person's work. Always fix loss, damage or frustration in ordinary use.
  Prefer a simple solution that covers 98% of cases over ten times the rules for 99%.
  Reserve complexity for near-complete coverage. State unlikely limits in one line.
- For two unlikely events together or a hostile local program, use cheap protection or
  none. Add no machinery, extra steps, warnings or refusals for everyone else.
- Weigh new concepts, checks and settings against their cost in ordinary use. On screens,
  in tool responses, briefs and docs, give readers what matters and little else. Give people
  enough to decide and agents a way to fetch the detail.
- No legacy or compatibility code before 1.0.0. Until then nothing has to keep working with an
  older build, format or name: a change of format is the new format, with at most a one-time
  conversion that is run once and not kept in the repository. Remove a reader, a fallback or an
  alias for something older when you meet it, and say so.
- Prevent recurring mistakes through design, types, lint or tests before adding rules.
  Redesign if a second review finds the same class of defect. After two failed fixes,
  reconsider whether the feature or complexity earns its place.
- Limits on performance, memory and size are guidelines until real use. Functionality, usability,
  stability and maintainability come first.
- Inspect before cleaning up. Remove only what this project made.

## A house in order
- Remove unused material. Give each fact and piece of logic one home. Edit the source
  of generated copies. Show information once per screen.
- Keep behaviour in code and tests. Delete completed plans. Write only what code cannot say about
  how to do something, promises, limits or how it should feel. Use one or two sentences where
  the reader will look.
- Treat pages, docs, skills, tool descriptions and briefs as product copy. Use plain
  English and one name per concept.
- Keep comments for non-obvious constraints and invariants. Remove history, plan
  citations and restatements of code in files you touch.
- Test behaviour people and callers rely on. Tests should survive refactoring. Change or
  remove tests tied to implementation details, wording or obsolete rules and explain why
  in the pull request.
  Never weaken a test to hide a defect.

## Doing the work
- Run everything through pnpm, never a bare `node`.
- Shapes live in `packages/contracts`. After changing one, run `pnpm gen` and commit the output.
- Sync, hosting and teams will build on these. Keep them:
  - Each copy of a space records its home, the one computer that changes the work in it and
    gives out references such as M-14.
  - A person's work changes only through an operation, whose commit records the request ID, the
    actor and a sequence number.
  - The app reaches a space only through the service's API.
  - A row that records who acted names an actor, never "the user". Bodies are text in rows.
  - What belongs to one computer (its folders, starting and stopping agents, the agent apps'
    sign-ins) stays out of a space's storage.
- A schema change is a new migration step. One open pull request touches
  `packages/storage/migrations` at a time.
- Create files and folders through `packages/files`, so each gets its exact mode whatever the umask.
- No task text, prompts or tokens in logs, command lines or URLs; a task's title may stand in the
  session name and the brief of a session the person opens.
- Every test carries an ID in square brackets in its title or its `describe`, such as
  `[S5.tree.move]`. `tests/ids.txt` lists every ID once: `pnpm ids --write` adds a new one.
  Retiring an ID is deleting its line by hand.
- A test that fails only under load assumes something about time or the machine: remove the
  assumption, not the assertion.
- Name a new dependency with its version and licence in the pull request.
- Names come from `packages/brand`.
- Work in your own folder. Delete it by its full name, and stop only processes you started.

## Verify and merge
- Every pull request needs passing checks and at least one independent review before merging.
- Ubuntu CI runs static checks, every product test, the short crash run, Chromium
  browser tests and the Linux x64 build. Windows CI runs the affected product tests.
  Changes to the build, install or window trigger builds on every platform.
- Main then runs, on its recent merges, every product test on Windows and macOS, the browser tests
  in Firefox on Windows and every build. The night runs everything, and a release is published
  only when everything passed on its tag.
- While you work, `pnpm check` runs what your change can affect, in about a minute, and lists what
  it did not run. It is not a verify: push to run the pull request's checks.
- A change to a behaviour changes its line in `docs/promises-and-limits.md` and the sentence in
  `docs/user/` it makes untrue, in the same pull request. A change in `docs/user/` runs
  `pnpm site` and commits `site/docs/`.
- A changed text that an agent acts on is tried on a small model where you can run one. The pull
  request says what you asked and what came back.
- The pull request says what changed for a person and shows the evidence: the check's output with
  the OS, and for UI work screenshots of the states that changed. Say what you did not test.
- A question for the owner goes in the pull request with the default you chose. Carry on with it.
- Rank findings by likelihood and impact. Hold the merge only for defects in ordinary use.
  Note rare limits in one line. If the head changes, get an independent review focused on
  the new diff and previous findings.
- Work on branches and merge through pull requests. Merge main into the branch first. Name the
  files in every commit: never `git add -A`.
- A pull request lands on main as one commit (a squash merge), so every commit on main is a
  state that passed its pull request's checks. Its title becomes that commit's subject and its
  description the body: write both to be read in the history. Start a branch from main, not from
  a branch that has not merged.

## Never
- push to main, rewrite published history or skip hooks;
- make, move or delete a release tag (`v*`), or start a release in any other way: only the owner releases;
- delete a person's data or a backup as a side effect of something else;
- put real task data, real names of people or organisations, or facts about a person's machines,
  accounts or paths in the repository, its logs, fixtures, screenshots or pull requests;
- open, copy, move or print an agent app's sign-in file or token, or look for an API key;
- change another app's trust or approval settings;
- create a user account on a real machine.
