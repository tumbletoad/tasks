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
- Build the best solution you can defend. When a plan, a rule, a comment, a test or existing code
  stands in the way of a better product, say so. Change it when it is yours to change. Propose it
  in your pull request when it is outside your task, also for code that was written earlier.
- Build it finished. What we build meets the bar of the finished product at once: the best
  design, the best experience for the person and the best architecture we can make, not a first
  version to polish later. What is left half-done gets forgotten. The exception is what the owner
  asks for as a test or an experiment, and it is named as one. Finished is not more: build fewer
  things, and finish each.
- Serve the common use, and leave the rare corner. A small, intuitive solution that serves how
  the product is normally used beats a complicated one that covers a little more: lean and 98%
  over ten times the rules and 99%. An unlikely corner case is left unhandled and stated as a
  limit in one line. A complicated solution is justified only where it gives near-complete
  coverage.
- Protect a person's work first. What ordinary use can turn into loss, damage or frustration is
  always fixed. For a case that needs two unlikely things at once, or a program on the same
  machine working against the product on purpose, take the cheap protection or none: no
  machinery, and no refusal, warning or extra step that every other person then meets.
- Fewer concepts, fewer steps, fewer refusals. Before you add a rule, a check, a setting or a
  warning that a person meets, ask who it helps in ordinary use and what it costs everyone else.
- Give each reader the whole of what matters for the work at hand, and little else. A person
  sees what they need to understand the work and decide. An agent gets enough to know the
  situation, and a way to fetch the detail. This holds for a screen, a tool's answer, a brief
  and a page of the docs.
- Fix the cause. A workaround with a comment that explains it is still a defect.
- No legacy or compatibility code before 1.0.0. Until then nothing has to keep working with an
  older build, format or name: a change of format is the new format, with at most a one-time
  conversion that is run once and not kept in the repository. Remove a reader, a fallback or an
  alias for something older when you meet it, and say so.
- When a mistake keeps coming back, make it impossible, or make a type, a lint rule or a test catch
  it. A written rule is the last resort.
- When a second review finds more of the same kind of defect, change the design. After a second
  failed fix, ask whether the feature or the cleverness is needed at all.
- Limits on performance, memory and size are guidelines until real use. Functionality, usability,
  stability and maintainability come first.
- Rewrite when you find a better solution. Clean up what is finished, after looking at it, and
  only what this project made.

## A house in order
- Every file and every line has a purpose and stands in its place. What has no purpose is
  removed, not moved and not kept for later.
- Nothing twice: no code written twice, no fact in two files, no information shown twice on one
  screen. A fact a person reads stands once: in `docs/user/` when it says how, in
  `docs/promises-and-limits.md` when it is a promise or a limit. A generated copy is not a
  second one: change its source.
- No specification text. Behaviour lives in code and tests, and the plan of a thing that is
  built is deleted.
- Write prose only for what code cannot say: how a person does something, a promise about
  their data, a limit (what is not protected), or how something should feel. One or two
  sentences, where a reader will look for it.
- What a person or an agent reads from TTasks is part of the product: the page, the docs, a
  skill, a tool's description, a brief. It is plain, cohesive English with one name for each
  thing, as simple as possible but not simpler.
- A comment says why, when the code cannot: an invariant, a constraint that is not obvious. No
  history, no review stories, no restating the code, no citing plan sections. Remove comments that
  fail this in the files you touch.
- A test checks behaviour a person or a caller depends on, and survives a refactor that keeps that
  behaviour. A test that pins a detail of the implementation, a wording, or a rule that no longer
  makes sense holds the product back: change or remove it and say so in the pull request. Never
  weaken a test to hide a real defect.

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
- A pull request merges when its own checks pass: on Ubuntu the static checks, every product test,
  the short crash run, the browser tests in Chromium and the Linux x64 build; on Windows the
  product tests the change reaches. A change to the build, the install or the window builds every
  platform.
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
- Substantial changes get an independent review. It ranks findings by how likely a person is to
  run into them and what it costs them. It holds a change only for what ordinary use meets, and
  notes a rare corner in one line.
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
