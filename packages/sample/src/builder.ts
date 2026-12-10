// What the sample and the demo share to make a space through the tree's own writer: the folder that
// appears only complete, the space and its writer, the person's and the agents' credentials, and
// requests sent as the service, a tool or the page sends them, at the instants the caller sets.
import { getRandomValues, randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { makeDir } from "@ttasks/files";
import type { RunState } from "@ttasks/contracts/runs";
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
  type Connection,
  type Credential,
  type Id,
  type IdPrefix,
  type MachineInfo,
  type RunResultRow,
  type WriteResult,
} from "@ttasks/storage";
import type { Rng } from "./rng.ts";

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
export interface Command {
  readonly command: string;
  readonly input: Record<string, unknown>;
}

/** What a run's step may carry besides its states. */
export interface StepMore {
  reason?: string;
  evidence?: Record<string, string | number | boolean>;
}

/**
 * Builds a space at `<spacesRoot>/<slug>`, which must not exist yet. It is built in a hidden folder
 * beside it and moved into place once closed, so the folder never holds part of a space: one that
 * an interrupted run leaves is named as a create's leftover.
 */
export async function buildSpace(
  spacesRoot: string,
  slug: string,
  fill: (folder: string) => Promise<Omit<SeededSpace, "folder">>,
): Promise<SeededSpace> {
  const folder = join(spacesRoot, slug);
  if (existsSync(folder)) throw new StorageError("SPACE_EXISTS", "A space folder is already there");
  const hidden = join(spacesRoot, `.${slug}.creating-${randomBytes(8).toString("hex")}`);
  try {
    makeDir(hidden, 0o700, { recursive: false });
    const seeded = await fill(join(hidden, slug));
    moveIntoPlace(join(hidden, slug), folder);
    return { ...seeded, folder };
  } finally {
    rmSync(hidden, { recursive: true, force: true });
  }
}

export interface BuilderOptions {
  name: string;
  owner: string;
  refPrefix: string;
  /** The space's authority machine: its ID, the name it registers and its OS. */
  machine: MachineInfo;
  /** The instant the space is made, where its history starts. */
  start: number;
  /** Draws every ID the builder makes, and the space's own. */
  rng: Rng;
  /** IDs of its own for the space, its first incarnation and its first actors, from the OS. */
  fresh: boolean;
  appVersion: string | undefined;
  /** The person's scope: `cli:<it>`, and the page's `ui:<it>`. */
  scope: string;
  /** Moves `now` on before each request `send` makes. */
  tick: (builder: Builder) => void;
}

/** A space being made, open for writing until `close`. */
export class Builder {
  /** The instant of the next request: every commit is at it. */
  now: number;
  readonly conn: Connection;
  readonly writer: TreeSpaceWriter;
  /** The space's folder, whose store holds the files a request attaches. */
  readonly folder: string;
  readonly space: string;
  readonly human: Credential;
  /** The person through the page, as its execution store writes a launch or a run. */
  readonly ui: Credential;
  readonly #options: BuilderOptions;
  /** The as_of of the last answer: what a request with a base saw. */
  #seen: string | undefined;

  private constructor(
    options: BuilderOptions,
    conn: Connection,
    folder: string,
    space: string,
    human: Id<"ac">,
  ) {
    this.#options = options;
    this.now = options.start;
    this.conn = conn;
    this.folder = folder;
    this.writer = new TreeSpaceWriter(conn, options.machine, () => this.now, {}, folder);
    this.space = space;
    this.human = this.credential(human, "human", `cli:${options.scope}`);
    this.ui = { ...this.human, scope_id: `ui:${options.scope}`, origin: "ui" };
  }

  /** Creates the space at `folder` and opens it for writing, its machine registered. */
  static async open(folder: string, options: BuilderOptions): Promise<Builder> {
    const { rng } = options;
    const driver = await checkedDriver();
    const version = options.appVersion === undefined ? {} : { appVersion: options.appVersion };
    const created = createSpace(driver, folder, {
      name: options.name,
      ownerLabel: options.owner,
      refPrefix: options.refPrefix,
      machineId: options.machine.id,
      now: () => options.start,
      // Drawn from the seed either way, so fresh IDs change nothing else the seed draws.
      random: (bytes) => {
        rng.fill(bytes);
        if (options.fresh) getRandomValues(bytes);
      },
      ...version,
    });
    const { conn } = openSpace(driver, created.folder, { role: "writer", ...version });
    // No flush per commit while the space is built: nobody uses the hidden folder, and a space
    // that a crash cut short is thrown away. FULL comes back before the close, whose checkpoint
    // then flushes the finished space once.
    conn.pragma("synchronous", "OFF");
    const builder = new Builder(
      options,
      conn,
      created.folder,
      created.space.spaceId,
      created.actors.human,
    );
    builder.writer.registerMachine();
    return builder;
  }

  /** An ID from the seed. */
  id<P extends IdPrefix>(prefix: P): Id<P> {
    return newId(prefix, (bytes) => {
      this.#options.rng.fill(bytes);
    });
  }

  credential(principal: Id<"ac">, kind: "human" | "agent", scope: string): Credential {
    return {
      scope_id: scope,
      principal_id: principal,
      actor_kind: kind,
      machine_id: this.#options.machine.id,
      origin: kind === "human" ? "cli" : "mcp",
    };
  }

  /**
   * An agent as the instance's tools connection records it when it first connects: under its
   * label, with its instance as a bookkeeping column.
   */
  agent(instance: string): Credential {
    const agent = this.writer.actor("agent", `agent:${instance}`);
    this.conn
      .prepare("UPDATE actors SET instance_id = $instance WHERE id = $id")
      .run({ instance, id: agent });
    return this.credential(agent, "agent", `grant:${instance}`);
  }

  /** One of the tree's commands, or several as one request, as the service or the page sends them. */
  send(actor: Credential, sent: Command | { commands: Command[] }, base = false): WriteResult {
    this.#options.tick(this);
    const result = this.writer.submit({
      space_id: this.space,
      request_id: this.id("op").slice(3),
      actor,
      ...sent,
      ...(base && this.#seen !== undefined ? { base: this.#seen } : {}),
    });
    // A random patch can set the values a task already has: then nothing changes.
    if (result.status !== "applied" && result.status !== "unchanged") {
      const named =
        "command" in sent ? sent.command : sent.commands.map((c) => c.command).join(", ");
      throw new Error(
        `a sample request was ${result.status}: ${result.error?.code ?? ""} (${named}: ${result.error?.message ?? ""})`,
      );
    }
    this.#seen = result.as_of;
    return result;
  }

  /** A note or a log entry on a task, as the service sends one, under `request`, at `now`. */
  note(actor: Credential, task: string, input: Record<string, unknown>, request: string): void {
    const result = this.writer.submit({
      space_id: this.space,
      request_id: request,
      actor,
      command: "note.add",
      input: { task, ...input },
    });
    if (result.status !== "applied") {
      throw new Error(`a sample note was ${result.status}: ${result.error?.code ?? ""}`);
    }
    this.#seen = result.as_of;
  }

  /** A launch's or a run's record, as the page's execution store writes it: the ID it names. */
  page(command: string, input: Record<string, unknown>): string {
    return String(this.send(this.ui, { command, input }).results[0]?.id);
  }

  /** One step of a run, as the execution store writes it, at the version it was decided on. */
  run(
    run: Id<"ru">,
    expect: RunState,
    next: RunState,
    more: StepMore = {},
    result?: RunResultRow,
  ): void {
    this.page("run.transition", {
      run,
      expect,
      expect_version: this.writer.run(run)?.version ?? 0,
      next,
      ...more,
      ...(result === undefined ? {} : { result }),
    });
  }

  /** Flushes and closes the space, and counts its rows per table. */
  close(): Omit<SeededSpace, "folder"> {
    this.conn.pragma("synchronous", "FULL");
    const counts: Record<string, number> = {};
    for (const { name } of this.conn
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all<{ name: string }>()) {
      // The search index is derived: its rows are not the space's.
      if (isSearchObject(name, name)) continue;
      counts[name] = Number(this.conn.prepare(`SELECT count(*) AS n FROM ${name}`).get()?.["n"]);
    }
    this.writer.close();
    return { machine: this.#options.machine.id, counts };
  }

  /** Closes the space after a failure: its folder is thrown away. */
  abandon(): void {
    this.writer.close();
  }
}
