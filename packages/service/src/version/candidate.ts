// The candidate's own checks: what a version must manage on this
// machine before it may become `current`, beyond its files (doctor's integrity row) and its runtime
// (the runtime gate). `ttasks install --finish` runs them before it switches current, and so
// does `ttasks doctor --self-test` from a version folder, the build's gate included.
//
//   candidate-space     a temporary space through the storage adapter: created by the space-admin
//                       worker,
//                       one task written through a writer in a storage worker, then a backup whose
//                       copy passes its integrity check
//   candidate-endpoint  a temporary ttasks-local/1 endpoint of this version (a socket beside the
//                       service's own, or a pipe of this install), a full handshake with a random
//                       key, and one rpc call that names the endpoint's instance
//   candidate-bridge    this version's own `ttasks mcp` in an empty home of its own, so with no
//                       service: initialize and tools/list must be answered from its
//                       lib/mcp-offline.json, with MCP frames only on stdout
//
// Each check works in a folder of its own below `<state>/tmp/` and removes it. None
// touches a running service, its socket, its spaces or its files, so an update can test its
// candidate while the old version still serves. Details name codes and fixed sentences only, never
// a path or a value of the environment.
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ENV_PREFIX, PRODUCT_NAME } from "@ttasks/brand";
import { startHelper, type Helper } from "@ttasks/launch/helpers";
import { openRpc } from "@ttasks/bridge/protocol";
import { DEFAULT_DRIVER, newId, StorageWorker, type MachineInfo } from "@ttasks/storage";
import { ensurePrivateDir, isPrivateDir, makeDir } from "../hub/files.ts";
import {
  canonicalStatePath,
  hostFacts,
  installId,
  MAX_SOCKET_PATH_BYTES,
  TTASKS_HOME,
  resolveLayout,
  runtimeNames,
  type HostFacts,
} from "../hub/paths.ts";
import { runAdmin } from "../hub/space-admin.ts";
import { serve } from "../local/index.ts";

/** What an install and an update say as a version's self-test starts. */
export function selfTestLine(version: string): string {
  return `Running the self-test of ${PRODUCT_NAME} ${version} (a minute or more on a slow computer) …`;
}

type CandidateId = "candidate-space" | "candidate-endpoint" | "candidate-bridge";

export interface CandidateCheck {
  readonly id: CandidateId;
  readonly status: "ok" | "fail" | "skip";
  readonly detail: string;
}

export interface CandidateOptions {
  /** The install's state folder: the checks work below its `tmp/`. */
  readonly state: string;
  /** The version and build under test, as its manifest names them. */
  readonly build: { readonly version: string; readonly build: string };
  /**
   * How to run this version's entry: the runtime and its arguments up to the entry file, for
   * example `[runtime/node, --report-exclude-env, lib/ttasks.mjs]`. Without it the bridge row is
   * skipped (a run from source has no version folder).
   */
  readonly entry?: readonly string[];
  /** The offline answers the bridge must give: the version's lib/mcp-offline.json. */
  readonly offline?: string;
  /** The host facts the endpoint's names come from. Default: this process's. */
  readonly facts?: HostFacts;
  /** The environment the bridge runs in, besides its own TTASKS_HOME. Default: this process's. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The deadline of the endpoint's and the bridge's check. */
  readonly timeoutMs?: number;
}

const CANDIDATE_TIMEOUT_MS = 60_000;

/**
 * The folder each check works in: `<state>/tmp/candidate-<random>`, exactly 0700 whatever the
 * umask. `<state>` and its `tmp` are made 0700 when missing and judged first: a check
 * writes nothing into a folder another user can change (`unsafe_permissions`; `ttasks install
 * --finish` has said which and how to fix it before it runs the checks).
 */
function scratch(state: string): string {
  const tmp = join(state, "tmp");
  for (const dir of [state, tmp]) {
    if (ensurePrivateDir(dir) !== undefined) {
      throw Object.assign(new Error("A folder of the check is not private"), {
        code: "unsafe_permissions",
      });
    }
  }
  const dir = join(tmp, `candidate-${randomBytes(6).toString("hex")}`);
  makeDir(dir, 0o700, { recursive: false });
  return dir;
}

/**
 * Removes a check's folder. One that cannot be removed (Windows refuses a file that a virus
 * scanner still reads) stays in `<state>/tmp/` until an uninstall with --delete-settings or
 * --delete-data: it says nothing about the version, so it never fails a check.
 */
const remove = (dir: string): void => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // It stays.
  }
};

const codeOf = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(code) ? code : "an error";
};

async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(Object.assign(new Error("timed out"), { code: "TIMEOUT" }));
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const OS: Readonly<Partial<Record<NodeJS.Platform, MachineInfo["os"]>>> = {
  linux: "linux",
  win32: "windows",
  darwin: "macos",
};

/**
 * A temporary space through the storage adapter, in the version's own worker threads. It has no
 * deadline: one could only abandon the workers, which would keep the space's files open (Windows
 * then cannot remove them) and the process alive. Each step ends by itself, a slow computer only
 * takes longer, and an update bounds its whole self-test (update.ts).
 */
export async function spaceCheck(options: CandidateOptions): Promise<CandidateCheck> {
  const id = "candidate-space";
  let dir: string;
  try {
    dir = scratch(options.state);
  } catch (error) {
    return { id, status: "fail", detail: `No temporary folder for the check: ${codeOf(error)}.` };
  }
  const folder = join(dir, "space");
  const machine: MachineInfo = {
    id: newId("m"),
    name: "candidate",
    os: OS[process.platform] ?? "linux",
  };
  let worker: StorageWorker | undefined;
  try {
    const created = await runAdmin({
      kind: "create",
      folder,
      name: "Candidate check",
      refPrefix: "C",
      takenPrefixes: [],
      machineId: machine.id,
      ownerLabel: "candidate",
    });
    if (created.kind !== "create") return { id, status: "fail", detail: "No space was made." };
    worker = await StorageWorker.start({ driver: DEFAULT_DRIVER });
    const writer = await worker.openSpaceWriter(folder, { machine });
    let seq: number;
    try {
      const human = await writer.actor("human", "candidate");
      // A task made by the tree's own command, as a space of this version makes one.
      const request = {
        space_id: created.spaceId,
        request_id: `candidate-${randomBytes(8).toString("hex")}`,
        actor: {
          scope_id: `candidate:${machine.id}`,
          principal_id: human,
          actor_kind: "human",
          machine_id: machine.id,
          origin: "cli",
        },
        command: "tasks.add",
        input: { tasks: [{ title: "Candidate check" }] },
      };
      const result = await writer.submit(request);
      if (result.status !== "applied") {
        return {
          id,
          status: "fail",
          detail: `A write to a temporary space was ${result.status}${result.error === undefined ? "" : ` (${result.error.code})`}.`,
        };
      }
      seq = result.seq;
    } finally {
      await writer.close();
    }
    const backupDir = join(dir, "backups");
    makeDir(backupDir, 0o700);
    const backup = await runAdmin({ kind: "backup", folder, backupDir });
    if (backup.kind !== "backup" || backup.backup.seq !== seq) {
      return {
        id,
        status: "fail",
        detail: "The temporary space's backup does not hold its write.",
      };
    }
    return {
      id,
      status: "ok",
      detail:
        "A temporary space was created, written through a writer and backed up with its integrity check.",
    };
  } catch (error) {
    return { id, status: "fail", detail: `A temporary space failed: ${codeOf(error)}.` };
  } finally {
    await worker?.close().catch(() => undefined);
    remove(dir);
  }
}

/**
 * Where the temporary endpoint listens: on Windows a pipe of this install's prefix with a random
 * name; on Linux and macOS a socket in a private folder beside the folder the service's own socket
 * uses, with a path as long as the service's: it fits where the service's fits.
 */
function endpointPath(
  options: CandidateOptions,
  facts: HostFacts,
): { path: string; dir: string | undefined } {
  const layout = resolveLayout(facts);
  const id = installId(canonicalStatePath(realpathSync.native(options.state), facts.platform));
  const names = runtimeNames(layout, id, facts, isPrivateDir);
  if (names.endpoint.kind === "pipe") {
    const random = randomBytes(4).toString("hex");
    return { path: `${names.endpoint.prefix}candidate-${random}`, dir: undefined };
  }
  // `<run>-<4 hex>/c.sock` is as long as the service's `<run>/ttasks.sock`.
  const dir = `${names.endpoint.dir}-${randomBytes(2).toString("hex")}`;
  return { path: join(dir, "c.sock"), dir };
}

/** A temporary ttasks-local/1 endpoint of this version, a handshake and one call. */
export async function endpointCheck(options: CandidateOptions): Promise<CandidateCheck> {
  const id = "candidate-endpoint";
  const facts = options.facts ?? hostFacts();
  let place: { path: string; dir: string | undefined };
  try {
    place = endpointPath(options, facts);
  } catch (error) {
    return {
      id,
      status: "fail",
      detail: `The endpoint's place could not be found: ${codeOf(error)}.`,
    };
  }
  const bytes = Buffer.byteLength(place.path);
  if (place.dir !== undefined && bytes > MAX_SOCKET_PATH_BYTES) {
    return {
      id,
      status: "fail",
      detail: `The temporary socket's path, ${place.path}, is ${String(bytes)} bytes: a socket path holds at most ${String(MAX_SOCKET_PATH_BYTES)}.`,
    };
  }
  const key = randomBytes(32);
  const instance = randomBytes(16).toString("hex");
  try {
    const run = async (): Promise<CandidateCheck> => {
      // Beside the service's socket folder, never above it: exactly 0700.
      if (place.dir !== undefined) makeDir(place.dir, 0o700, { recursive: false });
      const server = await serve({
        path: place.path,
        key,
        instance,
        service: options.build,
        handlers: { "service/status": () => ({ instance, state: "ready" }) },
      });
      try {
        const session = await openRpc({
          path: place.path,
          key,
          client: {
            kind: "cli",
            version: options.build.version,
            build: options.build.build,
            pid: process.pid,
            package: null,
            tty: { stdin: false, stdout: false },
          },
          context: { env: {} },
          connectTimeoutMs: 10_000,
        });
        try {
          const status = (await session.call("service/status", {}, { timeoutMs: 10_000 })) as {
            instance?: unknown;
          };
          if (session.bound.service.instance !== instance || status.instance !== instance) {
            return {
              id,
              status: "fail",
              detail: "The temporary endpoint answered as another instance.",
            };
          }
        } finally {
          session.close();
        }
      } finally {
        await server.close();
      }
      return {
        id,
        status: "ok",
        detail: `A temporary ${place.dir === undefined ? "pipe" : "socket"} took a ttasks-local/1 handshake and a call.`,
      };
    };
    return await within(run(), options.timeoutMs ?? CANDIDATE_TIMEOUT_MS);
  } catch (error) {
    return { id, status: "fail", detail: `A temporary endpoint failed: ${codeOf(error)}.` };
  } finally {
    if (place.dir !== undefined) remove(place.dir);
  }
}

/** The environment of the bridge under test: no TTasks variable but its own home. */
function bridgeEnv(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (!name.toUpperCase().startsWith(ENV_PREFIX)) out[name] = value;
  }
  out[TTASKS_HOME] = home;
  return out;
}

type Message = Record<string, unknown>;

/** This version's `ttasks mcp` with no service: initialize and tools/list from its offline file. */
export async function bridgeCheck(options: CandidateOptions): Promise<CandidateCheck> {
  const id = "candidate-bridge";
  const [file, ...args] = options.entry ?? [];
  if (file === undefined || options.offline === undefined) {
    return {
      id,
      status: "skip",
      detail: "Run from source: the bridge is checked in a version folder.",
    };
  }
  let expected: string;
  try {
    const offline = JSON.parse(readFileSync(options.offline, "utf8")) as {
      tools_list?: { result?: unknown };
    };
    expected = JSON.stringify(offline.tools_list?.result);
  } catch {
    return { id, status: "fail", detail: "lib/mcp-offline.json cannot be read." };
  }
  let dir: string;
  try {
    dir = scratch(options.state);
  } catch (error) {
    return { id, status: "fail", detail: `No temporary folder for the check: ${codeOf(error)}.` };
  }
  // A helper of the runner (@ttasks/launch helpers.ts), as every program doctor starts: it
  // ends with what it started at its deadline and when this process exits.
  let helper: Helper;
  try {
    helper = startHelper([file, ...args, "mcp"], {
      env: bridgeEnv(options.env ?? process.env, join(dir, "home")),
      cwd: dir,
      deadlineMs: (options.timeoutMs ?? CANDIDATE_TIMEOUT_MS) + 5_000,
      stdin: true,
      stdout: true,
      stderr: true,
    });
  } catch (error) {
    remove(dir);
    return { id, status: "fail", detail: `The bridge check failed: ${codeOf(error)}.` };
  }
  const { child } = helper;
  const { stdin, stdout, stderr } = child;
  const exit = helper.ended;
  if (stdin === null || stdout === null || stderr === null) {
    // Asked for as pipes, so never: the check fails rather than guess.
    helper.stop();
    await exit;
    remove(dir);
    return { id, status: "fail", detail: "The bridge check failed: no_pipes." };
  }
  try {
    const run = async (): Promise<CandidateCheck> => {
      const replies = new Map<unknown, Message>();
      const waiting = new Map<unknown, () => void>();
      const seen = { stray: false };
      let pending = "";
      stderr.resume();
      stdout.setEncoding("utf8").on("data", (chunk: string) => {
        pending += chunk;
        for (let end = pending.indexOf("\n"); end !== -1; end = pending.indexOf("\n")) {
          const line = pending.slice(0, end).replace(/\r$/, "");
          pending = pending.slice(end + 1);
          let message: Message | undefined;
          try {
            message = JSON.parse(line) as Message;
          } catch {
            message = undefined;
          }
          if (message?.["jsonrpc"] !== "2.0") {
            seen.stray = true;
            continue;
          }
          if ("id" in message && !("method" in message)) {
            replies.set(message["id"], message);
            waiting.get(message["id"])?.();
          }
        }
      });
      stdin.on("error", () => undefined);
      const ask = async (message: Message): Promise<Message | undefined> => {
        const replied =
          message["id"] === undefined
            ? Promise.resolve()
            : new Promise<void>((resolve) => waiting.set(message["id"], resolve));
        stdin.write(`${JSON.stringify(message)}\n`);
        await Promise.race([replied, exit]);
        return replies.get(message["id"]);
      };
      const init = await ask({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "candidate-check", version: options.build.version },
        },
      });
      await ask({ jsonrpc: "2.0", method: "notifications/initialized" });
      const tools = await ask({ jsonrpc: "2.0", id: 2, method: "tools/list" });
      stdin.end();
      const code = await exit;
      if (init?.["result"] === undefined) {
        return { id, status: "fail", detail: "The bridge did not answer initialize." };
      }
      if (JSON.stringify(tools?.["result"]) !== expected) {
        return { id, status: "fail", detail: "The bridge's tools/list is not its offline answer." };
      }
      if (seen.stray || pending !== "") {
        return {
          id,
          status: "fail",
          detail: "The bridge wrote something other than MCP frames to stdout.",
        };
      }
      if (code !== 0)
        return { id, status: "fail", detail: `The bridge exited with ${String(code)}.` };
      return {
        id,
        status: "ok",
        detail:
          "This version's ttasks mcp answered initialize and tools/list from its offline file.",
      };
    };
    return await within(run(), options.timeoutMs ?? CANDIDATE_TIMEOUT_MS);
  } catch (error) {
    return { id, status: "fail", detail: `The bridge check failed: ${codeOf(error)}.` };
  } finally {
    if (child.exitCode === null && child.signalCode === null) helper.stop();
    await exit;
    remove(dir);
  }
}

/** Every candidate check, in order. */
export async function candidateChecks(options: CandidateOptions): Promise<CandidateCheck[]> {
  return [await spaceCheck(options), await endpointCheck(options), await bridgeCheck(options)];
}
