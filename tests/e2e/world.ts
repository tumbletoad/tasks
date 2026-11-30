// One end-to-end world: a real service process (tests/e2e/serve-entry.ts) in a temporary
// TTASKS_HOME, serving the page's build on a loopback port the OS assigns, with three spaces of
// fixture data: the seeded Mira sample (areas, projects, tasks), a "Studio" with one task and a
// "Quiet" space whose views are empty. Sign-in goes the way `ttasks open` goes: a code from
// `ui/mint_code` over the socket, in the URL's fragment. The fake agent writes through the socket
// as an agent does (class `cli-agent`).
// Fixture data only. Tests only.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RpcError, type RpcSession } from "../../packages/bridge/src/protocol/index.ts";
import { findEntry, readsOnly, type ErrorBody } from "../../packages/contracts/src/index.ts";
import { atomicWrite } from "../../packages/files/src/index.ts";
import { createSpace, openSpace, type Id } from "../../packages/storage/src/index.ts";
import {
  instanceToml,
  registerSpaces,
  removeRuntimeDir,
  serviceEnv,
  Services,
  stateOf,
  tempRoot,
  waitReady,
  within,
  type ServiceJson,
} from "../../packages/service/test/harness.ts";
import { homeFolder, hostFacts } from "../../packages/service/src/hub/paths.ts";
import { agentHomeOf } from "../../packages/service/src/setup/agents.ts";
import { post } from "../../packages/service/test/http-client.ts";
import { classSession } from "../../packages/service/test/ops-helpers.ts";
import { checkedDriver, seedMira, seedTreeMira } from "../../packages/testkit/src/index.ts";
import {
  addBulkTasks,
  addFinishedTasks,
  addLargeSpace,
  setScales,
  type FinishedCounts,
  type Scales,
} from "./bulk.ts";
import type { FakeCodexCase } from "./codex-cases.ts";
import {
  FakeTerminal,
  fakeInstanceToml,
  type FakeAgent,
  type TerminalCall,
} from "./fake-terminal.ts";
import { fillTreeSpace, makeTreeSpace, type TreeSpace } from "./tree.ts";

/** The service runs as the sample's machine, so that machine's folders take this OS's form. */
const OS =
  process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";

/** Generous bounds: a loaded machine must not fail a test that is only slow. */
export const SLOW_MS = 120_000;

export interface SpaceInfo {
  readonly id: string;
  readonly name: string;
}

export interface FixtureTask {
  readonly id: string;
  readonly ref: string;
  readonly title: string;
  /** Its area's ID: the area view lists it (Today lists only what its sections select). */
  readonly area: string;
}

export interface World {
  readonly origin: string;
  /** The service's TTASKS_HOME: its log and crash reports are under its state folder. */
  readonly home: string;
  readonly mira: SpaceInfo;
  readonly studio: SpaceInfo;
  /** A space with no open task, area or project. Tests leave its views empty. */
  readonly quiet: SpaceInfo;
  /** The four-level tree space (tree.ts), in a world asked for one (`WorldOptions.tree`). */
  readonly tree: (TreeSpace & SpaceInfo) | undefined;
  /** A space on today's storage beside the trees, in a world asked for one (`WorldOptions.old`). */
  readonly old: SpaceInfo | undefined;
  /**
   * In a world asked for one (`WorldOptions.clock`): moves the tree spaces' clock on to `ms` after
   * this machine's time. It only goes forward: the writer never goes back.
   */
  readonly clock: (ms: number) => void;
  /** Copies of Mira's sample, one per scale of `WorldOptions.scales`, in its order. */
  readonly scaled: readonly SpaceInfo[];
  /** A task of Mira's in an area, for the launch. */
  readonly task: FixtureTask;
  /**
   * Another task of Mira's in an area, for a second launch: the tests of one file share the
   * world, and a task whose session still runs shows a Running tile.
   */
  readonly spare: FixtureTask;
  /**
   * The reference of Mira's task with a Confirmed terminal launch whose record names no end, as
   * builds before this one recorded every session.
   */
  readonly launched: string;
  /** Mira's portal project's folder, as the space stores it: a temporary folder that exists. */
  readonly portal: string;
  /** The `ttasks open` URL of a fresh code, landing on `to`. */
  signInUrl(to: string): Promise<string>;
  /**
   * Sets one of this machine's settings (`ui.theme`, `ui.single_keys`) as the page does, or resets
   * it with null. The tests of a file share its service: a test that changes one puts it back.
   */
  machine(key: string, value: unknown): Promise<void>;
  /** The fake terminal's command lines so far. */
  terminal(): TerminalCall[];
  /** The folders the file manager was asked to show so far, as the service resolved them. */
  folders(): string[];
  /** The app links the service was asked to open so far (a world with T3). */
  links(): string[];
  /**
   * How the fake `ttam` answers from now on (a world with a monitor): one of its modes, `""` for
   * the recording as it is, or `none` for no TTAM at all.
   */
  monitor(mode: string): void;
  /**
   * The homes and agents the fake `ttam` reports besides its recording (ttam.ts `--agents`), from
   * its next answer on; null for none.
   */
  monitorAgents(more: { homes: unknown[]; agents: unknown[] } | null): void;
  /** The agent home the fake agent's instance starts it on: the one the monitor reports it in. */
  readonly agentHome: string;
  /** The session IDs the held fake agents of this task were started with, oldest first. */
  agentSessions(ref: string): string[];
  /** The cases the next runs of the task `ref` play, in order (a world with runs). */
  codex(ref: string, cases: readonly FakeCodexCase[]): void;
  /**
   * The cases still left for the task `ref`: a run's fake Codex takes its case once its program
   * runs, which can be after the run's record says it runs.
   */
  codexLeft(ref: string): FakeCodexCase[];
  /** A run of the task `ref` that plays `gate` goes on to its answer: before, it holds its turn. */
  openGate(ref: string): void;
  /** The fake terminal refuses the next launch of this task (its ID), as one that would not start. */
  refuseNextOpen(task: string): void;
  failNextAgent(): void;
  /** The fake agents started on this task run until `release`. */
  hold(ref: string): void;
  /** The held agents of this task end, as an agent the person quits. */
  release(ref: string): void;
  /** The PIDs of the held agents started on this task, oldest first. */
  heldAgents(ref: string): number[];
  /**
   * Stops the service, runs `whileStopped`, and starts it again on the same home: the page's
   * origin changes with its port, so a page signs in again.
   */
  restart(whileStopped?: () => Promise<void>): Promise<void>;
  /** An agent logs on a task, through the service's request path as an agent does. */
  agentLog(space: string, task: string, text: string): Promise<void>;
  /**
   * Backs `space` up and restores the backup into a new folder beside it, as `ttasks space restore
   * --to` does: a read-only copy, not opened while the space is. Returns the copy's folder.
   */
  restoreCopy(space: string): Promise<string>;
  /** A space verb of the person's own, as `ttasks space <verb>` sends it: `list`, `close`, `claim`. */
  space(verb: string, params: Record<string, unknown>): Promise<unknown>;
  /**
   * Registers the fake agent's home for `space` as agent setup does, until the function it gives
   * takes the registration back. The home's own files are never read or written.
   */
  registerAgent(space: string): Promise<() => Promise<void>>;
  /**
   * An operation through the service's request path, as the person at a terminal (`user`) or an
   * agent makes it, with a fresh request ID. Returns its result.
   */
  op(
    space: string,
    op: string,
    input: Record<string, unknown>,
    as?: "user" | "agent",
  ): Promise<unknown>;
  close(): Promise<void>;
}

interface Described {
  readonly id: string;
  readonly name: string;
}

export interface WorldOptions {
  /** Fixture tasks to add to Mira's space before the service opens it (bulk.ts). */
  readonly bulk?: number;
  /** Finished fixture tasks to add to Mira's space before the service opens it (bulk.ts). */
  readonly finished?: FinishedCounts;
  /** Mira's space grown to the size of one in real use (bulk.ts addLargeSpace). */
  readonly large?: boolean;
  /** Spaces of their own besides Mira's, each a copy of her sample with these statuses and effort keys. */
  readonly scales?: readonly Scales[];
  /**
   * A second instance, after the fake agent: the fake Codex (fake-codex.ts), which can work on a
   * task in the background. `World.codex` picks the cases its runs play.
   */
  readonly runs?: boolean;
  /** The test kit's fake `ttam` as the Agent Monitor, in the mode `World.monitor` sets. */
  readonly monitor?: boolean;
  /**
   * A T3 Code instance after the fake agent, whose T3 is a fake T3 server with this home; the links
   * the service would open are recorded (`World.links`), never opened.
   */
  readonly t3?: string;
  /** More agents after the fake agent, each the fake agent under its own key and label. */
  readonly agents?: readonly FakeAgent[];
  /** A space on the new storage, four levels of projects deep (tree.ts), opened as `World.tree`. */
  readonly tree?: boolean;
  /**
   * Mira on today's storage, for the tests of what the page shows of it alone: today's New project
   * dialog and its area picker. They go with it. Such a world takes none of the options that write
   * more into Mira.
   */
  readonly today?: boolean;
  /**
   * One more space, on today's storage by name (`World.old`): the control of a test of what a
   * tree space alone shows. It goes with today's storage.
   */
  readonly old?: boolean;
  /**
   * The service's tree spaces decide by a clock the test moves on (`World.clock`), with the page's
   * own clock moved alike.
   */
  readonly clock?: boolean;
}

/** The T3 Code instance of a world with T3. */
export const T3_INSTANCE = { key: "t3", label: "T3 Code", glyph: "T3" } as const;

/** The fake Codex's instance in a world with runs: the first that can run, Run's default. */
export const CODEX_INSTANCE = { key: "codex-fake", label: "Codex · test", glyph: "Cx" } as const;
/** A second instance of the fake Codex, for a person's other agent: in Run's menu. */
export const CODEX_OTHER = { key: "codex-other", label: "Codex · other", glyph: "Cx" } as const;

const FAKE_CODEX = fileURLToPath(new URL("./fake-codex.ts", import.meta.url));

/** A project at the top of a space, with the projects right under it. */
export interface TopProject {
  readonly id: string;
  readonly name: string;
  readonly projects: readonly { readonly id: string; readonly name: string }[];
}

/** Mira's projects at the top, each with the ones right under it, as organize lists the tree. */
export async function topProjects(world: Pick<World, "op" | "mira">): Promise<TopProject[]> {
  const { projects } = (await world.op(world.mira.id, "group.manage", { action: "list" })) as {
    projects: { id: string; name: string; path: string }[];
  };
  return projects
    .filter((top) => !top.path.includes("/"))
    .map((top) => ({
      id: top.id,
      name: top.name,
      projects: projects
        .filter(
          (p) =>
            p.path.startsWith(`${top.path}/`) && !p.path.slice(top.path.length + 1).includes("/"),
        )
        .map((p) => ({ id: p.id, name: p.name })),
    }));
}

/** The folder a world keeps its files in: its service's home is `worldHome` in it. */
export type WorldFolder = ReturnType<typeof tempRoot>;

export const worldFolder = (): WorldFolder => tempRoot("e2e");

/** The service's TTASKS_HOME in a world's folder. */
export const worldHome = (folder: WorldFolder): string => join(folder.root, "h");

/**
 * Starts a world in the folder `given`, or in one of its own. A caller that gives the folder keeps
 * it when the start fails, to read the service's log, and removes it.
 */
export async function startWorld(
  ui: string,
  options: WorldOptions = {},
  given?: WorldFolder,
): Promise<World> {
  const temp = given ?? worldFolder();
  const services = new Services();
  const terminal = new FakeTerminal();
  let json: ServiceJson | undefined;
  const sessions: RpcSession[] = [];
  try {
    const home = worldHome(temp);
    const spacesRoot = join(temp.root, "spaces");
    mkdirSync(spacesRoot, { recursive: true });
    const today = options.today === true;
    if (today && [options.bulk, options.large, options.finished, options.scales].some(Boolean)) {
      throw new Error("a world on today's storage has the sample alone");
    }
    const seeded = await (today ? seedMira : seedTreeMira)(spacesRoot, { tasks: 12, os: OS });

    // The service's machine is the seeded space's authority, so the space opens for writing.
    const opened = openSpace(await checkedDriver(), seeded.folder, { role: "reader" });
    let machine: Id<"m">;
    let task: FixtureTask;
    let spare: FixtureTask;
    let launched: string;
    try {
      machine = opened.space.authority.machineId;
      const rows = opened.conn
        .prepare(
          today
            ? "SELECT t.id AS id, t.ref AS ref, t.title AS title, t.area_id AS area FROM tasks t " +
                "JOIN areas a ON a.id = t.area_id WHERE t.lifecycle = 'active' " +
                "AND t.deleted_at IS NULL ORDER BY a.position, t.position LIMIT 2"
            : // The project at the top above each task: its own, or the one its project is in.
              "SELECT t.id AS id, t.ref AS ref, n.title AS title, coalesce(g.id, p.id) AS area " +
                "FROM tasks t JOIN nodes n ON n.id = t.id " +
                "JOIN nodes p ON p.id = n.parent_id AND p.kind = 'project' " +
                "LEFT JOIN nodes g ON g.id = p.parent_id AND g.kind = 'project' " +
                "WHERE t.lifecycle = 'active' AND n.deleted_at IS NULL " +
                "ORDER BY coalesce(g.position, p.position), n.position LIMIT 2",
        )
        .all<{ id: string; ref: number; title: string; area: string }>();
      const [first, second] = rows.map((row) => ({
        id: row.id,
        ref: `${opened.space.refPrefix}-${String(row.ref)}`,
        title: row.title,
        area: row.area,
      }));
      if (first === undefined || second === undefined) {
        throw new Error("the fixture has fewer than two tasks in an area");
      }
      task = first;
      spare = second;
      const confirmed = opened.conn
        .prepare(
          "SELECT t.ref AS ref FROM launches l JOIN tasks t ON t.id = l.task_id " +
            "WHERE l.state = 'confirmed' AND l.route = 'terminal' LIMIT 1",
        )
        .get<{ ref: number }>();
      if (confirmed === undefined) throw new Error("the fixture has no Confirmed launch");
      launched = `${opened.space.refPrefix}-${String(confirmed.ref)}`;
    } finally {
      opened.conn.close();
    }
    if (options.bulk !== undefined) {
      await addBulkTasks(
        seeded.folder,
        { id: machine, name: "mira-desktop", os: OS },
        options.bulk,
      );
    }
    if (options.large === true) {
      await addLargeSpace(seeded.folder, { id: machine, name: "mira-desktop", os: OS });
    }
    const scaled: { path: string; id: string; name: string }[] = [];
    for (const [i, scales] of (options.scales ?? []).entries()) {
      const root = join(spacesRoot, `scaled-${String(i)}`);
      mkdirSync(root);
      const copy = await seedTreeMira(root, {
        seed: `scaled-${String(i)}`,
        tasks: 1,
        os: OS,
        machineId: machine,
      });
      await setScales(copy.folder, { id: machine, name: "mira-desktop", os: OS }, scales);
      const read = openSpace(await checkedDriver(), copy.folder, { role: "reader" });
      scaled.push({ path: copy.folder, id: read.space.spaceId, name: read.space.name });
      read.conn.close();
    }
    if (options.finished !== undefined) {
      await addFinishedTasks(
        seeded.folder,
        { id: machine, name: "mira-desktop", os: OS },
        options.finished,
      );
    }
    const treeMade =
      options.tree === true
        ? makeTreeSpace(await checkedDriver(), join(spacesRoot, "grove"), machine)
        : undefined;
    mkdirSync(stateOf(home), { recursive: true, mode: 0o700 });
    writeFileSync(
      join(stateOf(home), "machine.json"),
      JSON.stringify({
        machine_id: machine,
        name: "e2e-desktop",
        created_at: "2026-11-13T08:00:00.000Z",
      }),
      { mode: 0o600 },
    );
    // The fake agent is this machine's first instance: the page draws its tile. It is a
    // Claude Code instance, which can run tasks too, so a world with runs has the fake Codex
    // first: the page's first runner is its default Run.
    const holds = join(temp.root, "holds");
    mkdirSync(holds);
    // One file per task: a test and a run of another task never write the same file.
    const cases = join(temp.root, "codex-cases");
    mkdirSync(cases);
    const codexes =
      options.runs === true
        ? [CODEX_INSTANCE, CODEX_OTHER]
            .map((codex) =>
              instanceToml({
                id: codex.key,
                target: "codex-cli",
                label: codex.label,
                exec: process.execPath,
                args_prefix: [FAKE_CODEX],
                env: { FAKE_CODEX_CASES: cases },
              }),
            )
            .join("")
        : "";
    registerSpaces(
      home,
      [{ path: seeded.folder, id: opened.space.spaceId }, ...scaled],
      codexes +
        fakeInstanceToml(home, holds) +
        (options.agents ?? []).map((agent) => fakeInstanceToml(home, holds, agent)).join("") +
        (options.t3 === undefined
          ? ""
          : instanceToml({ id: T3_INSTANCE.key, target: "t3", label: T3_INSTANCE.label })),
    );
    const links = join(temp.root, "links.txt");
    writeFileSync(links, "");

    const shown = join(temp.root, "folders.txt");
    writeFileSync(shown, "");
    const clockFile = join(temp.root, "clock.txt");
    writeFileSync(clockFile, "0");
    const monitor = join(temp.root, "monitor.txt");
    writeFileSync(monitor, "");
    writeFileSync(`${monitor}.agents`, "");
    // Where the service starts the fake agent's Claude Code: no home is named, so the default.
    const agentHomeHere =
      agentHomeOf(
        { target: "claude-cli", env: {}, configHome: undefined },
        homeFolder(hostFacts(serviceEnv(home), process.platform)),
        process.platform,
      )?.home ?? "";
    /** One life of the service: its process, its page's origin and its two sessions. */
    const boot = async () => {
      const proc = terminal.startService(services, home, {
        E2E_UI: ui,
        E2E_FOLDERS: shown,
        ...(options.monitor === true ? { E2E_MONITOR: monitor } : {}),
        ...(options.clock === true ? { E2E_CLOCK: clockFile } : {}),
        ...(options.t3 === undefined ? {} : { T3CODE_HOME: options.t3, E2E_LINKS: links }),
      });
      json = await waitReady(home, proc.pid);
      const endpoint = json.endpoint?.path;
      const http = json["http"] as { port?: number } | null;
      if (endpoint === undefined || typeof http?.port !== "number") {
        throw new Error("the service reports no endpoint or UI port");
      }
      const user = await classSession(home, endpoint, "cli-interactive");
      sessions.push(user);
      const agent = await classSession(home, endpoint, "cli-agent", { CLAUDECODE: "1" });
      sessions.push(agent);
      return { proc, origin: `http://127.0.0.1:${String(http.port)}`, user, agent };
    };
    let life = await boot();
    const stop = async () => {
      for (const s of sessions.splice(0)) s.close();
      life.proc.send("stop");
      await within(life.proc.exit, SLOW_MS, "the service did not stop");
    };
    const { user } = life;
    /** A second space of the world: a tree space as Mira is, or on today's storage with her. */
    const second = async (name: string, prefix: string): Promise<{ space: Described }> => {
      const path = join(spacesRoot, name.toLowerCase());
      if (!today) {
        createSpace(await checkedDriver(), path, {
          name,
          refPrefix: prefix,
          ownerLabel: "user",
          machineId: machine,
          tree: true,
        });
      }
      return (await user.call(
        today ? "space/create" : "space/open",
        today ? { name, path, ref_prefix: prefix } : { path },
        { timeoutMs: SLOW_MS },
      )) as { space: Described };
    };
    const created = await second("Studio", "S");
    await user.call(
      "op/call",
      {
        space: created.space.id,
        op: "task.add",
        input: {
          tasks: [{ title: "Sketch the spring poster", inbox: true }],
          request_id: "e2e-studio-first-task-01",
        },
      },
      { timeoutMs: SLOW_MS },
    );
    const quiet = await second("Quiet", "Q");
    let old: SpaceInfo | undefined;
    if (options.old === true) {
      const path = join(spacesRoot, "old");
      createSpace(await checkedDriver(), path, {
        name: "Old",
        refPrefix: "O",
        ownerLabel: "user",
        machineId: machine,
        tree: false,
      });
      const { space } = (await user.call("space/open", { path }, { timeoutMs: SLOW_MS })) as {
        space: Described;
      };
      old = { id: space.id, name: space.name };
    }
    const openTree = async (made: { folder: string; name: string }) => {
      const id = (
        (await user.call("space/open", { path: made.folder }, { timeoutMs: SLOW_MS })) as {
          space: Described;
        }
      ).space.id;
      const filled = await fillTreeSpace((op, input) =>
        user.call("op/call", { space: id, op, input }, { timeoutMs: SLOW_MS }),
      );
      return { ...made, ...filled, id };
    };
    const tree = treeMade === undefined ? undefined : await openTree(treeMade);
    // The sample's portal folders are on Mira's machine, which is not here: this machine's are
    // temporary folders, so a launch of her tasks opens somewhere real. Her first task's own
    // folder inside the portal's moves along with it.
    const portalFolder = join(temp.root, "work", "lumen", "portal");
    mkdirSync(join(portalFolder, "appointments"), { recursive: true });
    const status = (await user.call(
      "op/call",
      { space: opened.space.spaceId, op: "space.status", input: {} },
      { timeoutMs: SLOW_MS },
    )) as { as_of: string };
    const portal = (
      (await user.call(
        "op/call",
        {
          space: opened.space.spaceId,
          op: "folder.manage",
          input: {
            action: "set",
            project: "lumen-portal",
            folder: portalFolder,
            base: status.as_of,
            request_id: "e2e-mira-portal-folder-01",
          },
        },
        { timeoutMs: SLOW_MS },
      )) as { folder: string }
    ).folder;

    let logs = 0;
    let ops = 0;
    let copies = 0;
    /** The world's own sign-in for `machine`, made once. */
    let token: string | undefined;
    return {
      get origin() {
        return life.origin;
      },
      home,
      mira: { id: opened.space.spaceId, name: opened.space.name },
      studio: { id: created.space.id, name: created.space.name },
      quiet: { id: quiet.space.id, name: quiet.space.name },
      old,
      tree,
      clock: (ms) => {
        if (options.clock !== true) throw new Error("the world has no clock to move");
        writeFileSync(clockFile, String(ms));
      },
      scaled: scaled.map(({ id, name }) => ({ id, name })),
      task,
      spare,
      launched,
      portal,
      signInUrl: async (to) => {
        const minted = (await life.user.call("ui/mint_code", {}, { timeoutMs: SLOW_MS })) as {
          code: string;
          port: number;
        };
        return `http://127.0.0.1:${String(minted.port)}/#k=${minted.code}&to=${encodeURIComponent(to)}`;
      },
      machine: async (key, value) => {
        const port = Number(new URL(life.origin).port);
        if (token === undefined) {
          const minted = (await life.user.call("ui/mint_code", {}, { timeoutMs: SLOW_MS })) as {
            code: string;
          };
          const signed = await post(port, "/api/v1/auth/redeem", { code: minted.code });
          if (signed.status !== 200)
            throw new Error(`auth/redeem answered ${String(signed.status)}`);
          token = (JSON.parse(signed.body) as { token: string }).token;
        }
        const reply = await post(port, "/api/v1/machine/pref", { key, value }, { token });
        if (reply.status !== 200) throw new Error(`machine/pref answered ${String(reply.status)}`);
      },
      monitorAgents: (more) => {
        atomicWrite(`${monitor}.agents`, more === null ? "" : JSON.stringify(more));
      },
      agentHome: agentHomeHere,
      agentSessions: (ref) => {
        try {
          return readFileSync(join(holds, `${ref}.sessions`), "utf8")
            .split("\n")
            .filter(Boolean);
        } catch {
          return [];
        }
      },
      monitor: (mode) => {
        atomicWrite(monitor, mode);
      },
      codex: (task, next) => {
        // Whole or not at all: the task's run reads its file while the test may write it.
        atomicWrite(join(cases, `${task}.json`), JSON.stringify(next));
      },
      openGate: (task) => {
        atomicWrite(join(cases, `${task}.go`), "");
      },
      codexLeft: (task) => {
        const file = join(cases, `${task}.json`);
        return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as FakeCodexCase[]) : [];
      },
      terminal: () => [...terminal.calls],
      folders: () =>
        readFileSync(shown, "utf8")
          .split("\n")
          .filter((line) => line !== ""),
      links: () =>
        readFileSync(links, "utf8")
          .split("\n")
          .filter((line) => line !== ""),
      refuseNextOpen: (task) => {
        terminal.refuse.push(task);
      },
      failNextAgent: () => {
        terminal.failNextAgent = true;
      },
      hold: (ref) => {
        writeFileSync(join(holds, ref), "");
      },
      release: (ref) => {
        rmSync(join(holds, ref), { force: true });
      },
      heldAgents: (ref) => {
        const file = join(holds, `${ref}.pids`);
        if (!existsSync(file)) return [];
        return readFileSync(file, "utf8")
          .split("\n")
          .filter((line) => line !== "")
          .map(Number);
      },
      space: (verb, params) => life.user.call(`space/${verb}`, params, { timeoutMs: SLOW_MS }),
      restoreCopy: async (space) => {
        copies += 1;
        const listed = (await life.user.call("space/list", {}, { timeoutMs: SLOW_MS })) as {
          spaces: { id?: string; folder: string }[];
        };
        const folder = listed.spaces.find((s) => s.id === space)?.folder;
        if (folder === undefined) throw new Error(`no space ${space}`);
        const made = (await life.user.call(
          "space/backup",
          { space: folder },
          { timeoutMs: SLOW_MS },
        )) as { backup: { name: string } };
        const to = join(spacesRoot, `copy-${String(copies)}`);
        await life.user.call(
          "space/restore",
          { backup: made.backup.name, to, of: folder },
          { timeoutMs: SLOW_MS },
        );
        return to;
      },
      agentLog: async (space, taskId, text) => {
        logs += 1;
        await life.agent.call(
          "op/call",
          {
            space,
            op: "entry.add",
            input: {
              task: taskId,
              kind: "progress",
              text,
              request_id: `e2e-agent-log-${String(logs).padStart(4, "0")}`,
            },
          },
          { timeoutMs: SLOW_MS },
        );
      },
      registerAgent: async (space) => {
        const account = homeFolder(hostFacts(serviceEnv(home), process.platform));
        const agent = agentHomeOf(
          { target: "claude-cli", env: {}, configHome: undefined },
          account,
          process.platform,
        );
        const granted = (await life.user.call(
          "setup/home_grant",
          { app: agent?.app, home: agent?.home, instance: "fake-agent-home", account: "", space },
          { timeoutMs: SLOW_MS },
        )) as { grant: { grant: string } };
        return async () => {
          await life.user.call(
            "setup/home_revoke",
            { grants: [granted.grant.grant] },
            { timeoutMs: SLOW_MS },
          );
        };
      },
      op: async (space, op, input, as = "user") => {
        ops += 1;
        const entry = findEntry(op);
        const params = {
          space,
          op,
          // A call that only reads takes no request ID; every write gets a fresh one.
          input:
            entry !== undefined && readsOnly(entry, input)
              ? input
              : { ...input, request_id: `e2e-world-op-${String(ops).padStart(4, "0")}` },
        };
        // A space the service is still opening answers that the call may be tried again: it is,
        // with the same request ID, as a client does.
        const until = Date.now() + SLOW_MS;
        for (;;) {
          try {
            return await (as === "user" ? life.user : life.agent).call("op/call", params, {
              timeoutMs: SLOW_MS,
            });
          } catch (error) {
            const body =
              error instanceof RpcError ? (error.data as ErrorBody | undefined) : undefined;
            const again = body?.code === "space_unavailable" && body.data?.["retryable"] === true;
            if (!again || Date.now() > until) throw error;
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
        }
      },
      restart: async (whileStopped) => {
        await stop();
        await whileStopped?.();
        life = await boot();
        // The page's sign-in for `machine` was the stopped service's port's.
        token = undefined;
        // Ready before its spaces are: Mira's answers once it is open again.
        const until = Date.now() + SLOW_MS;
        for (;;) {
          try {
            await life.user.call(
              "op/call",
              { space: opened.space.spaceId, op: "space.status", input: {} },
              { timeoutMs: SLOW_MS },
            );
            break;
          } catch (error) {
            if (Date.now() > until) throw error;
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
        }
      },
      close: async () => {
        for (const name of readdirSync(holds)) {
          if (!name.endsWith(".pids")) rmSync(join(holds, name), { force: true });
        }
        await within(terminal.close(), SLOW_MS, "the fake terminal did not close");
        await stop().catch(() => services.stopAll());
        removeRuntimeDir(json);
        temp.cleanup();
      },
    };
  } catch (error) {
    for (const s of sessions.splice(0)) s.close();
    await terminal.close();
    await services.stopAll();
    removeRuntimeDir(json);
    if (given === undefined && existsSync(temp.root)) temp.cleanup();
    throw error;
  }
}
