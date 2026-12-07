// The Mira sample space, through the tree's own writer: fixture text only, for the invented Mira
// Okafor and her space, "Mira" unless named otherwise. Deterministic in what it holds: the same
// seed, size and day give the same projects, tasks, words, people, instants, sources, folders,
// launches and runs on every machine. The IDs the tree's writer makes itself (its commits and
// changes) are its own.
//
// Every row comes from a request through the writer, as a person, an agent or the page sends it:
// two projects at the top with their projects, the tasks with their first source and note, the
// agents' log entries, Mira's edits and check-offs, her wrap-up of the first task, the folders of
// the portal project and of that task, two launches and two runs; then a knowledge page, a
// routine, a page and a task with its run in the Trash, and the project "Odd corners" with
// awkward rows, so that one sample puts every table through an upgrade.
import { getRandomValues, randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { makeDir } from "@ttasks/files";
import type { IntentState } from "@ttasks/contracts/launches";
import {
  CheckedDriver,
  createSpace,
  DEFAULT_DRIVER,
  isSearchObject,
  loadDriver,
  moveIntoPlace,
  newId,
  openSpace,
  StorageError,
  TreeSpaceWriter,
  type Credential,
  type Id,
  type IdPrefix,
  type MachineInfo,
  type RunResultRow,
  type WriteResult,
} from "@ttasks/storage";
import type { RunState } from "@ttasks/contracts/runs";
import { Rng } from "./rng.ts";
import {
  CONTEXTS,
  day,
  EFFORTS,
  LOG_KINDS,
  LOGS,
  MANY_NOTES,
  MIRA,
  NESTED,
  NOTES,
  ODD_CORNERS,
  ODD_TASKS,
  OUTCOMES,
  PAGE,
  ROUTINE,
  SOURCE_NUMBER_BASE,
  STATUSES,
  SUMMARIES,
  TITLES,
  TRASHED_PAGE,
  TRASHED_TASK,
} from "./text.ts";

/** The default seed and size of `pnpm seed`. */
export const DEFAULT_SEED = "mira";
export const DEFAULT_TASKS = 24;
export const MAX_TASKS = 2000;

/** Where a test's sample starts its history, so that it holds the same dates on every day. */
const FIXTURE_START = Date.UTC(2026, 10, 2, 8, 0, 0);

const HOUR_MS = 3_600_000;

/**
 * Where the history of a sample made at `now` starts: at eight in the morning, three days and two
 * hours per task before it. The history takes about two days and an hour and a half per task, so
 * it ends a day or more before `now`, and the person's own changes come after it.
 */
function startOf(now: number, tasks: number): number {
  const lead = new Date(now - (72 + 2 * tasks) * HOUR_MS);
  return Date.UTC(lead.getUTCFullYear(), lead.getUTCMonth(), lead.getUTCDate(), 8);
}

export interface MiraOptions {
  seed?: string;
  /** Tasks to generate, 1 to 2,000. */
  tasks?: number;
  /**
   * The instant the sample is made: its history ends before it, and its due dates fall around it.
   * Default: a test's sample, whose history starts on 2 November 2026.
   */
  now?: number;
  /**
   * IDs of its own for the space, its first incarnation and its two first actors, from the OS, as
   * a space made by a person has; everything else is still drawn from the seed. Two samples with
   * the same seed then never count as copies of one space.
   */
  fresh?: boolean;
  /** The app version written into space.json. */
  appVersion?: string;
  /**
   * The space's name. Its folder is the name in lower case, and its references start with the
   * name's first letter. Default: Mira.
   */
  name?: string;
  /**
   * The space's authority machine, as far as given: its ID (default: drawn from the seed), the name
   * it registers in the space (default: mira-desktop) and its OS, which its folders take the form
   * of (default: Linux). A service that runs as that machine on another OS cannot give anything a
   * folder.
   */
  machine?: Partial<MachineInfo>;
  /** Whether it holds the project "Odd corners" with its awkward rows. Default: true. */
  oddCorners?: boolean;
}

export interface SeededSpace {
  folder: string;
  /** The space's authority machine, which registered itself on the first open. */
  machine: Id<"m">;
  /** Rows per table. */
  counts: Record<string, number>;
}

let checked: Promise<CheckedDriver> | undefined;

/** The default driver, through the start-up check, once per process. */
const checkedDriver = (): Promise<CheckedDriver> =>
  (checked ??= loadDriver(DEFAULT_DRIVER).then((driver) => CheckedDriver.check(driver)));

/** One of the tree's commands, as a request names it. */
interface Command {
  readonly command: string;
  readonly input: Record<string, unknown>;
}

/**
 * Builds the Mira sample as a tree space at `<spacesRoot>/<its name in lower case>`. The folder must not exist yet. It
 * is built in a hidden folder beside it and moved into place once closed, so the folder never holds
 * part of a sample: one that an interrupted run leaves is named as a create's leftover. Returns the
 * folder and the rows per table.
 */
export async function seedMira(
  spacesRoot: string,
  options: MiraOptions = {},
): Promise<SeededSpace> {
  const taskCount = options.tasks ?? DEFAULT_TASKS;
  if (!Number.isSafeInteger(taskCount) || taskCount < 1 || taskCount > MAX_TASKS) {
    throw new RangeError(`tasks is an integer from 1 to ${String(MAX_TASKS)}`);
  }
  const slug = (options.name ?? MIRA.name).toLowerCase();
  const folder = join(spacesRoot, slug);
  if (existsSync(folder)) throw new StorageError("SPACE_EXISTS", "A space folder is already there");
  // A space's folder is named by its slug, so the sample is built under a hidden folder.
  const hidden = join(spacesRoot, `.${slug}.creating-${randomBytes(8).toString("hex")}`);
  try {
    makeDir(hidden, 0o700, { recursive: false });
    const seeded = await fill(join(hidden, slug), taskCount, options);
    moveIntoPlace(join(hidden, slug), folder);
    return { ...seeded, folder };
  } finally {
    rmSync(hidden, { recursive: true, force: true });
  }
}

/** Builds the sample at `folder`, which must not exist yet, and closes it. */
async function fill(
  folder: string,
  taskCount: number,
  options: MiraOptions,
): Promise<Omit<SeededSpace, "folder">> {
  const rng = new Rng(`mira-tree:${options.seed ?? DEFAULT_SEED}`);
  const random = (bytes: Uint8Array): void => {
    rng.fill(bytes);
  };
  const id = <P extends IdPrefix>(prefix: P): Id<P> => newId(prefix, random);
  const start = options.now === undefined ? FIXTURE_START : startOf(options.now, taskCount);
  const driver = await checkedDriver();
  // Drawn either way, so a given machine changes nothing else the seed draws.
  const drawn = newId("m", random);
  const machine = options.machine?.id ?? drawn;
  const os = options.machine?.os ?? MIRA.machine.os;
  const name = options.name ?? MIRA.name;
  const version = options.appVersion === undefined ? {} : { appVersion: options.appVersion };
  const created = createSpace(driver, folder, {
    name,
    ownerLabel: MIRA.owner,
    refPrefix: name.charAt(0).toUpperCase(),
    machineId: machine,
    now: () => start,
    // Drawn from the seed either way, so fresh IDs change nothing else the seed draws.
    random: (bytes) => {
      rng.fill(bytes);
      if (options.fresh === true) getRandomValues(bytes);
    },
    ...version,
  });
  const space = created.space.spaceId;
  const { conn } = openSpace(driver, created.folder, { role: "writer", ...version });
  // No flush per commit while the sample is built: nobody uses the hidden folder, and a sample
  // that a crash cut short is thrown away. FULL comes back before the close, whose checkpoint then
  // flushes the finished sample once.
  conn.pragma("synchronous", "OFF");
  // Every commit is some minutes after the one before.
  let now = start;
  const writer = new TreeSpaceWriter(
    conn,
    { id: machine, name: options.machine?.name ?? MIRA.machine.name, os },
    () => now,
  );
  try {
    writer.registerMachine();
    const credential = (
      principal: Id<"ac">,
      kind: "human" | "agent",
      scope: string,
    ): Credential => ({
      scope_id: scope,
      principal_id: principal,
      actor_kind: kind,
      machine_id: machine,
      origin: kind === "human" ? "cli" : "mcp",
    });
    const human = credential(created.actors.human, "human", "cli:mira");
    // An agent is recorded under the label its instance's tools connection gives it, as it first
    // connects; its instance is a bookkeeping column.
    const agents = ["codex-work", "claude-work"].map((instance) => {
      const agent = writer.actor("agent", `agent:${instance}`);
      conn
        .prepare("UPDATE actors SET instance_id = $instance WHERE id = $id")
        .run({ instance, id: agent });
      return credential(agent, "agent", `grant:${instance}`);
    });
    /** The as_of of the last answer: what a request with a base saw. */
    let seen: string | undefined;
    /** One of the tree's commands, or several as one request, as the service or the page sends them. */
    const send = (
      actor: Credential,
      sent: Command | { commands: Command[] },
      base = false,
    ): WriteResult => {
      now += rng.range(1, 90) * 60_000;
      const result = writer.submit({
        space_id: space,
        request_id: id("op").slice(3),
        actor,
        ...sent,
        ...(base && seen !== undefined ? { base: seen } : {}),
      });
      // A random patch can set the values a task already has: then nothing changes.
      if (result.status !== "applied" && result.status !== "unchanged") {
        throw new Error(`a sample request was ${result.status}: ${result.error?.code ?? ""}`);
      }
      seen = result.as_of;
      return result;
    };
    /**
     * A note or a log entry on a task, as the service sends one, under `request`: right after what
     * came before.
     */
    const note = (
      actor: Credential,
      task: string,
      input: Record<string, unknown>,
      request: string,
    ): void => {
      const result = writer.submit({
        space_id: space,
        request_id: request,
        actor,
        command: "note.add",
        input: { task, ...input },
      });
      if (result.status !== "applied") {
        throw new Error(`a sample note was ${result.status}: ${result.error?.code ?? ""}`);
      }
      seen = result.as_of;
    };

    // Two projects at the top, and three projects in them.
    const areas = [
      { id: id("p"), title: "Lumen" },
      { id: id("p"), title: "Home" },
    ];
    const projects = [
      { id: id("p"), area: 0, title: "Lumen portal" },
      { id: id("p"), area: 0, title: "Clinic sync" },
      { id: id("p"), area: 1, title: "Garden" },
    ];
    send(human, {
      commands: [
        ...areas.map((a) => ({ command: "project.make", input: { id: a.id, title: a.title } })),
        ...projects.map((p) => ({
          command: "project.make",
          input: { id: p.id, title: p.title, under: areas[p.area]?.id },
        })),
      ],
    });
    const portal = projects[0];
    if (portal === undefined) throw new Error("no project");

    // Tasks, each created by one request with its first source and note.
    const tasks: Id<"t">[] = [];
    const wrapped = new Map<Id<"t">, boolean>();
    for (let i = 0; i < taskCount; i += 1) {
      const creator = rng.chance(0.6) ? human : rng.pick(agents);
      const project = rng.chance(0.8) ? rng.pick(projects) : undefined;
      const taskId = id("t");
      const base = TITLES[i % TITLES.length] ?? "Task";
      const title =
        i < TITLES.length ? base : `${base} (${String(Math.floor(i / TITLES.length) + 1)})`;
      const effort = rng.pick(EFFORTS);
      const due = rng.chance(0.3) ? day(start + rng.range(0, 40) * 86_400_000) : null;
      const withSource = i === 0 || rng.chance(0.4);
      const withNote = i === 0 || rng.chance(0.3);
      // A task has at most one source, so a number from the task's index makes every source key
      // unique by construction.
      const n = SOURCE_NUMBER_BASE + i;
      const kind = rng.pick(["email", "ticket", "pr"] as const);
      const source = {
        email: { key: `email:<${String(n)}.fixture@mail.lumen.example>`, who: "Tomas" },
        ticket: { key: `jira:LUM-${String(n)}`, who: "Aiko" },
        pr: { key: `github:lumen/portal#${String(n)}`, who: "Aiko" },
      }[kind];
      const sent = start - rng.range(1, 48) * 3_600_000;
      const addressee = rng.pick(["self", "agents"] as const);
      const body = rng.pick(NOTES);
      // Drawn in the order the sample always drew them: the task's fields, then its source's.
      const draft = {
        id: taskId,
        title,
        brief: rng.pick(SUMMARIES),
        description: rng.pick(CONTEXTS),
        status: rng.pick(STATUSES),
        inbox: project === undefined,
        priority: rng.range(1, 4),
        ...(effort === null ? {} : { effort }),
        ...(due === null ? {} : { due: { date: due } }),
        ...(project === undefined ? {} : { under: project.id }),
      };
      const sources = withSource
        ? [
            {
              kind,
              title: `Re: ${title}`,
              key: source.key,
              who: source.who,
              url: `https://lumen.example/${kind}/${String(n)}`,
              at: sent,
            },
          ]
        : [];
      send(creator, {
        command: "tasks.draft",
        input: { groups: [], drafts: [{ draft, sources }], folders: [] },
      });
      if (withNote) {
        // Its request ID is its task's, so the seed draws what it drew when the note came with
        // the task's own request.
        note(
          creator,
          taskId,
          { body, kind: "note", ...(addressee === "agents" ? { for_agents: true } : {}) },
          `note-${taskId.slice(2)}`,
        );
      }
      tasks.push(taskId);
    }

    // Follow-ups: agents log progress, Mira edits and checks tasks off.
    tasks.forEach((taskId, i) => {
      if (i === 0 || rng.chance(0.35)) {
        const agent = rng.pick(agents);
        const kind = rng.pick(LOG_KINDS);
        // Drawn in the order the sample always drew them: the words, then the time.
        const body = rng.pick(LOGS);
        now += rng.range(1, 90) * 60_000;
        note(agent, taskId, { body, kind }, id("op").slice(3));
      }
      if (i === 0 || rng.chance(0.25)) {
        send(
          human,
          {
            commands: [
              {
                command: "task.patch",
                input: { task: taskId, set: { brief: rng.pick(SUMMARIES.slice(2)) } },
              },
              {
                command: "task.patch",
                input: { task: taskId, set: { priority: rng.range(1, 3) } },
              },
            ],
          },
          true,
        );
      }
      if (i === 0 || rng.chance(0.2)) {
        const outcome = rng.chance(0.5) ? rng.pick(OUTCOMES) : undefined;
        send(human, { command: "task.complete", input: { task: taskId } }, true);
        if (outcome !== undefined) {
          send(human, { command: "task.wrap_up", input: { task: taskId, outcome } }, true);
        }
        wrapped.set(taskId, outcome !== undefined);
      }
    });

    // Launches and runs, as the execution store writes them: one request per click and per
    // transition, from the page. Mira opens an open task in Codex · work's terminal, whose shim
    // claims and settles, and the same task through Claude Code's link, which the service loses
    // track of in a restart; she runs it in Codex · work, which succeeds, and queues a second run
    // that she takes out of the queue.
    const ui: Credential = { ...human, scope_id: "ui:mira", origin: "ui" };
    /** A launch's or a run's record, as the page's execution store writes it. */
    const page = (command: string, input: Record<string, unknown>): string =>
      String(send(ui, { command, input }).results[0]?.id);
    const opened = tasks.find((t) => !wrapped.has(t)) ?? tasks[0];
    if (opened === undefined) throw new Error("no task");
    const taskVersion = Number(
      conn
        .prepare(
          "SELECT max(n.version, t.version) AS v FROM tasks t JOIN nodes n ON n.id = t.id " +
            "WHERE t.id = $id",
        )
        .get({ id: opened })?.["v"],
    );
    const click = (instance: string, route: string): Id<"la"> =>
      page("launch.create", {
        task: opened,
        instance,
        route,
        folder: null,
        task_version: taskVersion,
        // SHA-256 of the brief, which is never stored.
        brief_hash: "5f1d0c3a".repeat(8),
      }) as Id<"la">;
    const step = (
      launch: Id<"la">,
      expect: IntentState,
      next: IntentState,
      more: { reason?: string; evidence?: Record<string, string | number | boolean> } = {},
    ): void => {
      page("launch.transition", { launch, expect, next, ...more });
    };
    const terminal = click("codex-work", "terminal");
    step(terminal, "prepared", "dispatching");
    step(terminal, "dispatching", "dispatched", {
      evidence: { claim: "claim-fixture-1", claimed_at: start + 3_600_000 },
    });
    step(terminal, "dispatched", "confirmed", {
      evidence: { pid: 48213, pid_started_at: start + 3_600_400 },
    });
    const link = click("claude-work", "link");
    step(link, "prepared", "dispatching");
    step(link, "dispatching", "unknown", { reason: "lost" });

    const limits = { max_turns: 50, wall_ms: 1_800_000, idle_ms: 600_000 };
    const queued = page("run.create", {
      task: opened,
      instance: "codex-work",
      adapter: "codex",
      folder: null,
      request: "Check the appointment export and fix the time zone.",
      brief_hash: "7c2e9a41".repeat(8),
      permission: "full-access",
      limits,
    }) as Id<"ru">;
    const runStep = (
      run: Id<"ru">,
      expect: RunState,
      next: RunState,
      more: { reason?: string; evidence?: Record<string, string | number | boolean> } = {},
      result?: RunResultRow,
    ): void => {
      page("run.transition", {
        run,
        expect,
        // Every transition names the version it was decided on, as the execution store's do.
        expect_version: writer.run(run)?.version ?? 0,
        next,
        ...more,
        ...(result === undefined ? {} : { result }),
      });
    };
    runStep(queued, "queued", "starting");
    runStep(queued, "starting", "running", {
      evidence: { pid: 51007, pid_started_at: start + 7_200_300 },
    });
    runStep(queued, "running", "running", {
      evidence: { native_id: "0199a3f2-7c41-7d20-9b6e-3f1c2a4b5d6e" },
    });
    runStep(
      queued,
      "running",
      "succeeded",
      {},
      {
        ok: true,
        outcome: "success",
        exit_code: 0,
        signal: null,
        native_id: "0199a3f2-7c41-7d20-9b6e-3f1c2a4b5d6e",
        text: "The export now writes local times with their zone.",
        error: null,
        usage: { input_tokens: 18_400, cached_input_tokens: 12_000, output_tokens: 2_100 },
        app_tools: null,
        declined: 0,
        permission_denials: 0,
        duration_ms: 412_000,
      },
    );
    const refresh = page("run.create", {
      task: opened,
      instance: "codex-work",
      adapter: "codex",
      folder: null,
      request: "Check the other exports for the same time zone.",
      brief_hash: "3b8d0f62".repeat(8),
      permission: "read-only",
      limits,
    }) as Id<"ru">;
    runStep(refresh, "queued", "cancelled");

    // Mira wraps up her first task, which the sample always checks off, when it has no outcome
    // yet; then she gives the portal project its folder on her machine, and that task a folder of
    // its own inside it.
    const first = tasks[0];
    if (first === undefined) throw new Error("no task");
    const outcome = OUTCOMES[0];
    if (wrapped.get(first) === false && outcome !== undefined) {
      send(human, { command: "task.wrap_up", input: { task: first, outcome } }, true);
    }
    const sep = os === "windows" ? "\\" : "/";
    send(
      human,
      {
        commands: [
          {
            command: "project.folder_set",
            input: { node: portal.id, path: ["~", "work", "lumen", "portal"].join(sep) },
          },
          {
            command: "task.folder_set",
            input: {
              node: first,
              path: ["~", "work", "lumen", "portal", "appointments"].join(sep),
            },
          },
        ],
      },
      true,
    );

    // What the tasks above leave out. An agent writes the portal's release checklist, and Mira adds
    // a line to it; she waters the garden every Saturday, and did once.
    const writing = agents[1];
    if (writing === undefined) throw new Error("no agent");
    const checklist = id("pg");
    send(writing, {
      command: "page.create",
      input: {
        id: checklist,
        on: portal.id,
        title: PAGE.title,
        brief: PAGE.brief,
        body: PAGE.body,
      },
    });
    send(human, { command: "page.append", input: { page: checklist, text: PAGE.added } });
    const garden = projects[2];
    if (garden === undefined) throw new Error("no project");
    const routine = id("t");
    send(human, { command: "routine.set", input: { id: routine, ...ROUTINE, under: garden.id } });
    send(human, { command: "routine.done", input: { routine } }, true);

    // A page and a task in the Trash: the task with the run that drafted what it asked for.
    const home = areas[1];
    if (home === undefined) throw new Error("no project");
    const notes = id("pg");
    send(human, { command: "page.create", input: { id: notes, on: home.id, ...TRASHED_PAGE } });
    send(human, { command: "page.trash", input: { page: notes } });
    const pricing = id("t");
    send(human, {
      command: "tasks.add",
      input: { tasks: [{ id: pricing, title: TRASHED_TASK.title, under: portal.id }] },
    });
    const drafted = page("run.create", {
      task: pricing,
      instance: "claude-work",
      adapter: "claude-print",
      folder: null,
      request: TRASHED_TASK.request,
      brief_hash: "9a4c1e70".repeat(8),
      permission: "full-access",
      limits,
    }) as Id<"ru">;
    runStep(drafted, "queued", "starting");
    runStep(drafted, "starting", "running", {
      evidence: { pid: 52114, pid_started_at: now },
    });
    runStep(
      drafted,
      "running",
      "succeeded",
      {},
      {
        ok: true,
        outcome: "success",
        exit_code: 0,
        signal: null,
        native_id: null,
        text: TRASHED_TASK.answer,
        error: null,
        usage: { input_tokens: 9_200, cached_input_tokens: 4_000, output_tokens: 1_300 },
        app_tools: null,
        declined: 0,
        permission_denials: 0,
        duration_ms: 198_000,
      },
    );
    send(human, { command: "task.delete", input: { task: pricing } }, true);

    // A project of awkward rows: long, in other scripts, with emoji and marks, a description with
    // all of Markdown, a chain of subtasks and a task with many notes.
    if (options.oddCorners !== false) {
      const odd = id("p");
      send(human, { command: "project.make", input: { id: odd, title: ODD_CORNERS } });
      send(human, {
        command: "tasks.add",
        input: { tasks: ODD_TASKS.map((task) => ({ id: id("t"), ...task, under: odd })) },
      });
      let parent: string = odd;
      for (const title of NESTED) {
        const nested = id("t");
        send(human, {
          command: "tasks.add",
          input: { tasks: [{ id: nested, title, under: parent }] },
        });
        parent = nested;
      }
      const busy = id("t");
      send(human, {
        command: "tasks.add",
        input: { tasks: [{ id: busy, title: MANY_NOTES.title, under: odd }] },
      });
      for (let n = 1; n <= MANY_NOTES.count; n += 1) {
        const agent = rng.chance(0.5);
        now += rng.range(1, 30) * 60_000;
        note(
          agent ? rng.pick(agents) : human,
          busy,
          agent
            ? { body: `${String(n)}. ${rng.pick(LOGS)}`, kind: rng.pick(LOG_KINDS) }
            : { body: `${String(n)}. ${rng.pick(NOTES)}`, kind: "note" },
          id("op").slice(3),
        );
      }
    }

    conn.pragma("synchronous", "FULL");
    const counts: Record<string, number> = {};
    for (const { name } of conn
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all<{ name: string }>()) {
      // The search index is derived: its rows are not the sample's.
      if (isSearchObject(name, name)) continue;
      counts[name] = Number(conn.prepare(`SELECT count(*) AS n FROM ${name}`).get()?.["n"]);
    }
    return { machine, counts };
  } finally {
    writer.close();
  }
}
