// The Mira sample space, through the tree's own writer: fixture text only, for the invented Mira
// Okafor and her space "Mira" with reference prefix M. Deterministic in what it holds: the same
// seed and size give the same projects, tasks, words, people, instants, sources, folders, launches
// and runs on every machine. The IDs the tree's writer makes itself (its commits and changes) are
// its own.
//
// Every row comes from a request through the writer, as a person, an agent or the page sends it:
// two projects at the top with their projects, the tasks with their first source and note, the
// agents' log entries, Mira's edits and check-offs, her wrap-up of the first task, the folders of
// the portal project and of that task, two launches and two runs.
import { join } from "node:path";
import type { IntentState } from "@ttasks/contracts/launches";
import {
  createSpace,
  isSearchObject,
  newId,
  openSpace,
  TreeSpaceWriter,
  type Credential,
  type Id,
  type IdPrefix,
  type RunResultRow,
  type WriteResult,
} from "@ttasks/storage";
import {
  CONTEXTS,
  checkedDriver,
  day,
  DEFAULT_SEED,
  DEFAULT_TASKS,
  EFFORTS,
  LOG_KINDS,
  LOGS,
  MAX_TASKS,
  MIRA,
  NOTES,
  OUTCOMES,
  SOURCE_NUMBER_BASE,
  STATUSES,
  SUMMARIES,
  TITLES,
  type MiraOptions,
  type SeededSpace,
} from "./mira.ts";
import type { RunState } from "@ttasks/contracts/runs";
import { Rng } from "./rng.ts";

/** One of the tree's commands, as a request names it. */
interface Command {
  readonly command: string;
  readonly input: Record<string, unknown>;
}

/**
 * Builds the Mira sample as a tree space at `<spacesRoot>/mira`. The folder must not exist yet.
 * Returns the folder and the rows per table.
 */
export async function seedMira(
  spacesRoot: string,
  options: MiraOptions = {},
): Promise<SeededSpace> {
  const seed = options.seed ?? DEFAULT_SEED;
  const taskCount = options.tasks ?? DEFAULT_TASKS;
  if (!Number.isSafeInteger(taskCount) || taskCount < 1 || taskCount > MAX_TASKS) {
    throw new RangeError(`tasks is an integer from 1 to ${String(MAX_TASKS)}`);
  }
  const rng = new Rng(`mira-tree:${seed}`);
  const random = (bytes: Uint8Array): void => {
    rng.fill(bytes);
  };
  const id = <P extends IdPrefix>(prefix: P): Id<P> => newId(prefix, random);
  const start = Date.UTC(2026, 10, 2, 8, 0, 0);
  const driver = await checkedDriver();
  // Drawn either way, so a given machine changes nothing else the seed draws.
  const drawn = newId("m", random);
  const machine = options.machineId ?? drawn;
  const os = options.os ?? MIRA.machine.os;
  const version = options.appVersion === undefined ? {} : { appVersion: options.appVersion };
  const created = createSpace(driver, join(spacesRoot, MIRA.slug), {
    name: MIRA.name,
    ownerLabel: MIRA.owner,
    refPrefix: MIRA.refPrefix,
    machineId: machine,
    now: () => start,
    random,
    ...version,
  });
  const space = created.space.spaceId;
  const { conn } = openSpace(driver, created.folder, { role: "writer", ...version });
  // No flush per commit while the sample is built: nobody uses the new folder before this returns,
  // and a sample that a crash cut short is thrown away. FULL comes back before the close, whose
  // checkpoint then flushes the finished sample once.
  conn.pragma("synchronous", "OFF");
  // Every commit is some minutes after the one before.
  let now = start;
  const writer = new TreeSpaceWriter(conn, { id: machine, name: MIRA.machine.name, os }, () => now);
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

    conn.pragma("synchronous", "FULL");
    const counts: Record<string, number> = {};
    for (const { name } of conn
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all<{ name: string }>()) {
      // The search index is derived: its rows are not the sample's.
      if (isSearchObject(name, name)) continue;
      counts[name] = Number(conn.prepare(`SELECT count(*) AS n FROM ${name}`).get()?.["n"]);
    }
    return { folder: created.folder, machine, counts };
  } finally {
    writer.close();
  }
}
