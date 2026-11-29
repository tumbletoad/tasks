// The Mira sample on a tree space: the people, projects and texts of the sample on today's storage
// (mira.ts), written through the tree's own writer by the operations the service sends it. What
// only today's storage has is left out: a place, an alias, learnings on a finish, and the two
// preference rows no space keeps any more. The same seed
// and size give the same tasks, in the same projects, with the same words and instants; the IDs
// the writer makes itself are its own. Fixture text only.
import { join } from "node:path";
import {
  createSpace,
  isSearchObject,
  newId,
  openSpace,
  TreeSpaceWriter,
  type Credential,
  type Id,
  type IdPrefix,
  type LaunchState,
  type Operation,
  type RunResultRow,
  type RunState,
  type WriteResult,
} from "@ttasks/storage";
import {
  checkedDriver,
  CONTEXTS,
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
import { Rng } from "./rng.ts";

/**
 * Builds the Mira sample as a tree space at `<spacesRoot>/mira`. The folder must not exist yet.
 * Returns the folder and the rows per table.
 */
export async function seedTreeMira(
  spacesRoot: string,
  options: Omit<MiraOptions, "steps"> = {},
): Promise<SeededSpace> {
  const seed = options.seed ?? DEFAULT_SEED;
  const taskCount = options.tasks ?? DEFAULT_TASKS;
  if (!Number.isSafeInteger(taskCount) || taskCount < 1 || taskCount > MAX_TASKS) {
    throw new RangeError(`tasks is an integer from 1 to ${String(MAX_TASKS)}`);
  }
  const rng = new Rng(`tasks-mira-tree:${seed}`);
  // The clock draws from a seed of its own: how often the writer reads it changes no task.
  const ticks = new Rng(`tasks-mira-tree-clock:${seed}`);
  const random = (bytes: Uint8Array): void => {
    rng.fill(bytes);
  };
  const id = <P extends IdPrefix>(prefix: P): Id<P> => newId(prefix, random);
  const start = Date.UTC(2026, 10, 2, 8, 0, 0);
  const driver = await checkedDriver();
  const drawn = id("m");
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
    tree: true,
    ...version,
  });
  let now = start;
  const { conn } = openSpace(driver, created.folder, { role: "writer", ...version });
  const writer = new TreeSpaceWriter(
    conn,
    { id: machine, name: MIRA.machine.name, os },
    // Every commit is some minutes after the one before.
    () => (now += ticks.range(1, 90) * 60_000),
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
    const agents = [
      { label: "Codex · work", instance: "codex-work" },
      { label: "Claude Code · work", instance: "claude-work" },
    ].map(({ label, instance }) =>
      credential(writer.actor("agent", label), "agent", `grant:${instance}`),
    );
    /** The as_of of the last answer: what the next request with a base saw. */
    let seen: string | undefined;
    const submit = (actor: Credential, ops: Operation[], base?: boolean): WriteResult => {
      const result = writer.submit({
        space_id: created.space.spaceId,
        request_id: id("op").slice(3),
        actor,
        ops,
        ...(base === true && seen !== undefined ? { base: seen } : {}),
      });
      // A random patch can set the values a task already has: then nothing changes.
      if (result.status !== "applied" && result.status !== "unchanged") {
        throw new Error(`a sample request was ${result.status}: ${result.error?.code ?? ""}`);
      }
      seen = result.as_of;
      return result;
    };

    // Lumen and Home at the top, each with its projects.
    const areas = [
      { id: id("a"), title: "Lumen" },
      { id: id("a"), title: "Home" },
    ];
    const projects = [
      { id: id("p"), area: 0, title: "Lumen portal" },
      { id: id("p"), area: 0, title: "Clinic sync" },
      { id: id("p"), area: 1, title: "Garden" },
    ];
    submit(human, [
      ...areas.map((a) => ({ kind: "area.create" as const, id: a.id, title: a.title })),
      ...projects.map((p) => ({
        kind: "project.create" as const,
        id: p.id,
        title: p.title,
        area: areas[p.area]?.id ?? null,
      })),
    ]);

    // Tasks, each created by one request with its first source and note.
    const tasks: Id<"t">[] = [];
    const completed = new Set<Id<"t">>();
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
      // A task has at most one source, so a number from the task's index makes every key unique.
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
      submit(creator, [
        {
          kind: "task.create",
          id: taskId,
          title,
          summary: rng.pick(SUMMARIES),
          context: rng.pick(CONTEXTS),
          status: rng.pick(STATUSES),
          inbox: project === undefined,
          priority: rng.range(1, 4),
          ...(effort === null ? {} : { effort }),
          ...(due === null ? {} : { due: { date: due } }),
          ...(project === undefined ? {} : { project: project.id }),
        },
        ...(withSource
          ? [
              {
                kind: "source.add" as const,
                task: taskId,
                source: {
                  kind,
                  title: `Re: ${title}`,
                  key: source.key,
                  who: source.who,
                  url: `https://lumen.example/${kind}/${String(n)}`,
                  at: sent,
                },
              },
            ]
          : []),
        ...(withNote ? [{ kind: "note.add" as const, task: taskId, body, addressee }] : []),
      ]);
      tasks.push(taskId);
    }

    // Agents log progress; Mira edits tasks and checks some off. The first task gets each.
    tasks.forEach((taskId, i) => {
      if (i === 0 || rng.chance(0.35)) {
        const agent = rng.pick(agents);
        const kind = rng.pick(LOG_KINDS);
        submit(agent, [{ kind: "log.add", task: taskId, body: rng.pick(LOGS), log_kind: kind }]);
      }
      if (i === 0 || rng.chance(0.25)) {
        submit(
          human,
          [
            { kind: "task.patch", task: taskId, set: { summary: rng.pick(SUMMARIES.slice(2)) } },
            { kind: "task.patch", task: taskId, set: { priority: rng.range(1, 3) } },
          ],
          true,
        );
      }
      if (i === 0 || rng.chance(0.2)) {
        // The first task is always wrapped up, with what came of it.
        const wrapped = i === 0 || rng.chance(0.5);
        submit(
          human,
          [
            { kind: "task.complete", task: taskId },
            ...(wrapped
              ? [{ kind: "task.wrap_up" as const, task: taskId, outcome: rng.pick(OUTCOMES) }]
              : []),
          ],
          true,
        );
        completed.add(taskId);
      }
    });

    // Mira's portal project has its folder on her machine, and her first task one of its own
    // inside it.
    const sep = os === "windows" ? "\\" : "/";
    const [portal] = projects;
    const [first] = tasks;
    if (portal === undefined || first === undefined) throw new Error("no portal");
    submit(
      human,
      [
        {
          kind: "project.folder_set",
          project: portal.id,
          path: ["~", "work", "lumen", "portal"].join(sep),
        },
        {
          kind: "task.folder_set",
          task: first,
          path: ["~", "work", "lumen", "portal", "appointments"].join(sep),
        },
      ],
      true,
    );

    // Launches and runs, as the execution store writes them: one request per click and per
    // transition, from the page. Mira opens an open task in Codex · work's terminal, whose shim
    // claims and settles, and the same task through Claude Code's link, which the service loses
    // track of in a restart.
    const ui: Credential = { ...human, scope_id: "ui:mira", origin: "ui" };
    const store = (op: Operation): string => {
      const result = writer.submit({
        space_id: created.space.spaceId,
        request_id: id("op").slice(3),
        actor: ui,
        ops: [op],
      });
      if (result.status !== "applied") {
        throw new Error(`a sample launch was ${result.status}: ${result.error?.code ?? ""}`);
      }
      return String(result.results[0]?.id);
    };
    const opened = tasks.find((t) => !completed.has(t)) ?? first;
    const taskVersion = Number(
      conn
        .prepare(
          "SELECT max(n.version, t.version) AS v FROM tasks t JOIN nodes n ON n.id = t.id " +
            "WHERE t.id = $id",
        )
        .get({ id: opened })?.["v"],
    );
    const click = (instance: string, route: string): Id<"la"> =>
      store({
        kind: "launch.create",
        task: opened,
        instance,
        route,
        place: null,
        task_version: taskVersion,
        // SHA-256 of the brief, which is never stored.
        brief_hash: "5f1d0c3a".repeat(8),
      }) as Id<"la">;
    const step = (
      launch: Id<"la">,
      expect: LaunchState,
      next: LaunchState,
      more: { reason?: string; evidence?: Record<string, string | number | boolean> } = {},
    ): void => {
      store({ kind: "launch.transition", launch, expect, next, ...more });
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

    // Mira runs the opened task in Codex · work, which succeeds, and queues a second run of it
    // that she removes from the queue. Every transition names the version it was decided on.
    const limits = { max_turns: 50, wall_ms: 1_800_000, idle_ms: 600_000 };
    const queue = (request: string, hash: string, permission: string): Id<"ru"> =>
      store({
        kind: "run.create",
        task: opened,
        instance: "codex-work",
        adapter: "codex",
        place: null,
        request,
        brief_hash: hash.repeat(8),
        permission,
        limits,
      }) as Id<"ru">;
    const move = (
      run: Id<"ru">,
      expect: RunState,
      next: RunState,
      more: { evidence?: Record<string, string | number | boolean> } = {},
      result?: RunResultRow,
    ): void => {
      store({
        kind: "run.transition",
        run,
        expect,
        expect_version: writer.run(run)?.version ?? 0,
        next,
        ...more,
        ...(result === undefined ? {} : { result }),
      });
    };
    const ran = queue(
      "Check the appointment export and fix the time zone.",
      "7c2e9a41",
      "full-access",
    );
    move(ran, "queued", "starting");
    move(ran, "starting", "running", {
      evidence: { pid: 51007, pid_started_at: start + 7_200_300 },
    });
    move(ran, "running", "running", {
      evidence: { native_id: "0199a3f2-7c41-7d20-9b6e-3f1c2a4b5d6e" },
    });
    move(
      ran,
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
    const second = queue(
      "Check the other exports for the same time zone.",
      "3b8d0f62",
      "read-only",
    );
    move(second, "queued", "cancelled");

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
