// The install's sample in the check of a signed build (install-check.ts): the sample on disk, a
// service of the install's own to open it with, and what a person reads from it, to compare across
// an upgrade.
//
// Only a service opens a space, so the check starts the install's own with `serve`, inside the
// check's work folder and never through the OS, and stops it on every way out: asked first, so it
// removes what it made outside that folder (on Linux /run/user/<uid>/ttasks-<install ID>/), then
// killed. It refuses to run as root or as an elevated administrator, as on Windows' CI runners:
// there the check proves the sample from its files alone and says what it left out.
// safe-exit comes first: a cancelled check ends through process.exit here.
import "../../packages/bridge/src/safe-exit.ts";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { openRpc, parseKey } from "../../packages/bridge/src/protocol/index.ts";
import { detectIdentity, tooPrivileged } from "../../packages/service/src/hub/identity.ts";
import { KEY_FILE } from "../../packages/service/src/hub/key.ts";
import { canonicalStatePath, installId } from "../../packages/service/src/hub/paths.ts";
import {
  probeService,
  processAlive,
  readServiceRecord,
  shutdownService,
} from "../../packages/service/src/install/context.ts";
import { SCHEMA_STEPS } from "../../packages/storage/migrations/index.ts";
import type { SpaceFormat } from "../../packages/storage/src/rows.ts";
import { encodeRevision } from "../../packages/storage/src/schema.ts";
import { testEnv } from "../../packages/testkit/src/env.ts";
import { runProgram, stableCommand, type Ran, type Release } from "../install/test/kit.ts";

export const sampleOf = (root: string): string => join(root, "spaces", "sample");

const shown = (ran: Ran): string => `\n  exit ${String(ran.status)}\n${ran.stdout}\n${ran.stderr}`;

/** Whether the service runs as this account: not as root, and not elevated. */
export const serviceRuns = (): boolean => !tooPrivileged(detectIdentity());

/** What the check leaves out where the service does not run as this account. */
export const NO_SERVICE =
  "the service does not run as this account (root or an elevated administrator), so opening and reading the sample are left to the systems that can run it";

/** The sample on disk: complete, with the space's own files, as this machine's, and no leftover. */
export function sampleOnDisk(root: string): void {
  const sample = sampleOf(root);
  const manifest = JSON.parse(readFileSync(join(sample, "space.json"), "utf8")) as {
    name?: unknown;
    authority?: { machine_id?: unknown };
  };
  const machine = JSON.parse(readFileSync(join(root, "state", "machine.json"), "utf8")) as {
    machine_id?: unknown;
  };
  if (manifest.name !== "Sample" || !existsSync(join(sample, "space.db"))) {
    throw new Error(`${sample} holds no sample`);
  }
  if (manifest.authority?.machine_id !== machine.machine_id) {
    throw new Error("the sample is not this machine's");
  }
  const leftovers = readdirSync(join(root, "spaces")).filter((name) => name.startsWith("."));
  if (leftovers.length > 0) throw new Error(`the sample left ${leftovers.join(", ")}`);
}

/**
 * Runs `use` while a service of the install at `root` runs, which must report `version`. The
 * service is started with `serve` and stopped when `use` ends, fails, or the check is cancelled.
 */
export async function withService<T>(
  root: string,
  version: string,
  use: () => Promise<T> | T,
): Promise<T> {
  const state = join(root, "state");
  const id = installId(canonicalStatePath(realpathSync.native(state), process.platform));
  const env = testEnv();
  const service = spawn(stableCommand(root), ["serve"], {
    env,
    stdio: "ignore",
    windowsHide: true,
    // The stable launcher gives the service a hidden console of its own.
    detached: true,
  });
  const exited = new Promise<number | null>((done) => service.once("exit", done));
  let stopping: Promise<void> | undefined;
  const stop = () =>
    (stopping ??= (async () => {
      const pid = readServiceRecord(state)?.pid;
      await shutdownService(state, id, env, 10_000);
      const end = Date.now() + 20_000;
      while (pid !== undefined && processAlive(pid) && Date.now() < end) await pause(100);
      if (pid !== undefined && processAlive(pid)) process.kill(pid, "SIGKILL");
      if (service.exitCode === null && service.signalCode === null) service.kill("SIGKILL");
      await exited;
    })());
  const cancelled = (signal: NodeJS.Signals) => {
    void stop().finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
  };
  process.once("SIGINT", cancelled);
  process.once("SIGTERM", cancelled);
  try {
    const end = Date.now() + 90_000;
    for (;;) {
      const probe = await probeService(state, id, env, 5_000);
      if (probe.answers && probe.status.state === "ready") {
        if (probe.status.version !== version) {
          throw new Error(`the service runs ${probe.status.version}, not ${version}`);
        }
        break;
      }
      const code = await Promise.race([exited, pause(200).then(() => "running" as const)]);
      if (code !== "running") throw new Error(`the installed service exited ${String(code)}`);
      if (Date.now() > end) throw new Error("the installed service did not become ready");
    }
    return await use();
  } finally {
    await stop();
    process.off("SIGINT", cancelled);
    process.off("SIGTERM", cancelled);
  }
}

/**
 * Opens the sample in the running service as a person at a terminal does (`space open` is theirs,
 * and the check has no terminal). It must open for writing: this machine writes it.
 */
export async function openSample(root: string, build: Release): Promise<void> {
  const state = join(root, "state");
  const endpoint = readServiceRecord(state)?.endpoint;
  if (endpoint === undefined) throw new Error("the installed service names no endpoint");
  const session = await openRpc({
    path: endpoint,
    key: parseKey(readFileSync(join(state, KEY_FILE), "utf8")),
    client: {
      kind: "cli",
      version: build.version,
      build: build.build,
      pid: process.pid,
      package: null,
      tty: { stdin: true, stdout: true },
    },
    context: { env: {} },
  });
  let opened: unknown;
  try {
    opened = await session.call("space/open", { path: sampleOf(root) });
  } finally {
    session.close();
  }
  const served = (opened as { space?: { state?: unknown } } | undefined)?.space?.state;
  if (served !== "open") throw new Error(`the sample opens ${String(served)}, not open`);
}

/**
 * The running service serves the sample for writing, as it did before it started: once it has
 * opened it, which on a new build may take a migration first.
 */
export async function sampleOpenHere(root: string): Promise<void> {
  const end = Date.now() + 300_000;
  for (;;) {
    const { spaces } = cli(root, ["space", "list"], false) as {
      spaces: { folder?: unknown; state?: unknown }[];
    };
    const served = spaces.find((space) => space.folder === sampleOf(root))?.state;
    if (served === "open") return;
    if (served !== "opening" || Date.now() > end) {
      throw new Error(`the service serves the sample ${String(served)}, not open`);
    }
    await pause(500);
  }
}

/** One of the installed command's reads, as JSON. */
function cli(root: string, args: readonly string[], inSample = true): unknown {
  const ran = runProgram(stableCommand(root), [
    ...args,
    ...(inSample ? ["--space", "Sample"] : []),
    "--json",
  ]);
  if (ran.status !== 0) throw new Error(`${args.join(" ")} failed${shown(ran)}`);
  return JSON.parse(ran.stdout) as unknown;
}

type Json = Record<string, unknown>;

const pick = (from: Json | undefined, fields: readonly string[]): Json | undefined =>
  from === undefined
    ? undefined
    : Object.fromEntries(fields.filter((f) => f in from).map((f) => [f, from[f]]));

/** A tree row's fields a person reads. A field a later build adds is not compared. */
const ROW = ["key", "kind", "parent", "depth", "title", "lifecycle", "status"] as const;
const ROW_MORE = ["inbox", "due", "brief", "finished"] as const;

/**
 * What a person reads from the sample, by name: the whole tree, page after page, and exact
 * contents a migration could lose while every row still counts the same: the first task's note
 * and who wrote it, its log entry, its source, a knowledge page's body, and every run's task and
 * answer.
 */
export function readSample(root: string): Record<string, unknown> {
  const pages: Json[] = [];
  let cursor: string | undefined;
  do {
    const page = cli(root, [
      "tree",
      "space",
      ...(cursor === undefined ? [] : ["--cursor", cursor]),
    ]) as Json;
    pages.push(page);
    cursor = typeof page["cursor"] === "string" ? page["cursor"] : undefined;
  } while (cursor !== undefined);
  const first = pages[0] ?? {};
  const rows = pages.flatMap((page) => (page["rows"] as Json[] | undefined) ?? []);

  const shown = cli(root, ["show", "S-1"]) as {
    task: { instructions?: Json[]; notes?: Json[]; log?: Json[]; sources?: Json[] };
    trail?: { pages?: { ref: string }[] }[];
  };
  const task = shown.task;
  const pageRef = (shown.trail ?? []).flatMap((level) => level.pages ?? [])[0]?.ref;
  const page = pageRef === undefined ? undefined : (cli(root, ["read", pageRef]) as Json);
  const { runs } = cli(root, ["run", "list"]) as { runs: { id: string }[] };
  return {
    tree: {
      root: first["root"],
      counts: first["counts"],
      rows: rows.map((row) => pick(row, [...ROW, ...ROW_MORE])),
    },
    "the first task's note": pick([...(task.instructions ?? []), ...(task.notes ?? [])][0], [
      "author",
      "for_agents",
      "text",
    ]),
    "the first task's log entry": pick(task.log?.[0], ["author", "kind", "text"]),
    "the first task's source": pick(task.sources?.[0], [
      "key",
      "kind",
      "title",
      "who",
      "url",
      "at",
    ]),
    "a knowledge page": pick(page, ["ref", "title", "brief", "body"]),
    runs: runs.map((run) =>
      pick(cli(root, ["run", "show", run.id]) as Json, [
        "id",
        "task",
        "state",
        "request",
        "answer",
      ]),
    ),
  };
}

/** The format of the sample on disk, as its space.json says. */
export function sampleFormat(root: string): SpaceFormat {
  const manifest = JSON.parse(readFileSync(join(sampleOf(root), "space.json"), "utf8")) as {
    format: SpaceFormat;
  };
  return manifest.format;
}

/**
 * `read`, made by a build of `format`, with the statuses this build's later steps rename by their
 * new key: the upgrade renames them on purpose, and any other change still reads differently.
 */
export function renamedSince(
  read: Record<string, unknown>,
  format: SpaceFormat,
): Record<string, unknown> {
  const renames = SCHEMA_STEPS.filter(
    (step) => encodeRevision(step.format) > encodeRevision(format),
  ).flatMap((step) => (step.renamesStatuses === undefined ? [] : [step.renamesStatuses]));
  const renamed = (status: unknown) =>
    renames.reduce((key, rename) => (typeof key === "string" ? (rename[key] ?? key) : key), status);
  const tree = read["tree"] as { rows: (Json | undefined)[] };
  return {
    ...read,
    tree: {
      ...tree,
      rows: tree.rows.map((row) =>
        row === undefined || !("status" in row) ? row : { ...row, status: renamed(row["status"]) },
      ),
    },
  };
}

/** Throws unless every part of `read` was found: the reader then reads what it should. */
export function readWhole(read: Record<string, unknown>): void {
  const missing = Object.entries(read)
    .filter(([, value]) => value === undefined || (Array.isArray(value) && value.length === 0))
    .map(([name]) => name);
  if (missing.length > 0) throw new Error(`the sample has no ${missing.join(", ")} to compare`);
}

/** Where `a` and `b` first differ, as a path from their top, with both values there. */
function firstDifference(a: unknown, b: unknown, path: string): string | undefined {
  if (JSON.stringify(a) === JSON.stringify(b)) return undefined;
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const key of keys) {
      const deeper = firstDifference(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
        `${path}${Array.isArray(a) ? `[${key}]` : `.${key}`}`,
      );
      if (deeper !== undefined) return deeper;
    }
  }
  const cut = (value: unknown) => {
    const text = value === undefined ? "nothing" : JSON.stringify(value);
    return text.length > 300 ? `${text.slice(0, 300)}…` : text;
  };
  return `${path}: before ${cut(a)}, after ${cut(b)}`;
}

/** What reads differently in `after`: each part by its name, where it first differs. */
export function differences(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): string[] {
  return Object.keys(before).flatMap((name) => {
    const found = firstDifference(before[name], after[name], name);
    return found === undefined ? [] : [found];
  });
}
