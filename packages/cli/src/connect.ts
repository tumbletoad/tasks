// Finding the service: `<state>/service.json` names the endpoint, the
// key is `<state>/ipc.key`, read for every connection. A 2 s connect timeout. The CLI waits up to
// 10 s for a service that is starting (service.json says `starting` for a live PID) or does not
// answer the handshake yet. The CLI never starts the service here: only `ttasks service start`
// and `ttasks open` do. Every failure is `service_unavailable` with its reason.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import {
  LocalError,
  openRpc,
  parseKey,
  rpcContextEnv,
  type RpcSession,
  type TransportReason,
} from "@ttasks/bridge/protocol";
import { AppError } from "@ttasks/contracts";
import {
  hostFacts,
  IPC_KEY,
  LayoutError,
  resolveLayout,
  SERVICE_JSON,
} from "@ttasks/service/paths";
import type { Io } from "./io.ts";
import { RESTART_HINT } from "./output.ts";

/** This CLI's version and build. The release build stamps its own. */
export const CLI_BUILD = { version: "0.0.0", build: "source" } as const;

/** Connect timeout 2 s, and up to 10 s for a service that is starting or slow to answer. */
const CONNECT_MS = 2_000;
const STARTING_WAIT_MS = 10_000;

export interface ServiceRecord {
  readonly state?: unknown;
  readonly pid?: unknown;
  readonly instance?: unknown;
  readonly version?: unknown;
  readonly build?: unknown;
  readonly protocol?: unknown;
  readonly started_at?: unknown;
  readonly endpoint?: { readonly kind?: unknown; readonly path?: unknown } | null;
}

/** The state folder of this install, from the account's home or TTASKS_HOME. */
export function stateDir(io: Pick<Io, "env" | "platform">): string {
  try {
    return resolveLayout(hostFacts(io.env, io.platform)).state;
  } catch (error) {
    if (error instanceof LayoutError) {
      throw new AppError({
        code: "invalid_input",
        message: `${PRODUCT_NAME}'s folders cannot be found: ${error.message}.`,
        data: { issues: [{ path: "TTASKS_HOME", message: "Invalid" }] },
      });
    }
    throw error;
  }
}

export function readServiceRecord(state: string): ServiceRecord | undefined {
  try {
    const value = JSON.parse(readFileSync(join(state, SERVICE_JSON), "utf8")) as unknown;
    return typeof value === "object" && value !== null ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the process `pid` names is running (or runs as someone this one may not signal). */
export function alive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The CLI's own reasons: nothing was sent to a service that is starting or did not answer. */
type Reason = TransportReason | "starting" | "no_answer";

const TEXT: Record<Reason, { message: string; hint?: string }> = {
  not_running: {
    message: `${PRODUCT_NAME}'s service is not running.`,
    hint: `${CLI_NAME} service start`,
  },
  starting: {
    message: `${PRODUCT_NAME}'s service is still starting.`,
    hint: "Try again in a moment.",
  },
  no_answer: {
    message: `${PRODUCT_NAME}'s service did not answer. Nothing was sent.`,
    hint: "Try again in a moment.",
  },
  unreachable: {
    message: `${PRODUCT_NAME}'s service cannot be reached from this process.`,
    hint: `Inside a sandbox, use ${PRODUCT_NAME}'s MCP tools instead`,
  },
  untrusted_endpoint: {
    message: `Something other than ${PRODUCT_NAME}'s service answers at its endpoint. Nothing was sent.`,
    hint: `Run: ${CLI_NAME} doctor`,
  },
  connection_lost: {
    message: `The connection to ${PRODUCT_NAME}'s service was lost. The call may or may not have applied.`,
    hint: "Run the same command again with the same --request-id.",
  },
  restart_session: {
    message: `The running ${PRODUCT_NAME} service is newer than this ${CLI_NAME} command.`,
    hint: `Run the ${CLI_NAME} command of the current install.`,
  },
  service_too_old: {
    message: `A newer ${PRODUCT_NAME} is installed than the running service.`,
    hint: RESTART_HINT,
  },
};

/** A call that ran past its time limit: the service is slow, and the connection was closed. */
const LATE = {
  message: `${PRODUCT_NAME}'s service did not answer in time. The call may or may not have applied.`,
  hint: TEXT.connection_lost.hint,
};

/** A transport failure as the TTasks error body. */
export function transportError(reason: Reason, retryable: boolean, detail?: string): AppError {
  const text = reason === "connection_lost" && detail === "timeout" ? LATE : TEXT[reason];
  return new AppError({
    code: "service_unavailable",
    message: text.message,
    ...(text.hint === undefined ? {} : { hint: text.hint }),
    data: { reason, retryable, ...(detail === undefined ? {} : { detail }) },
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The service record once it is past `starting`, waiting until `deadline` for a live one. */
async function settledRecord(state: string, deadline: number): Promise<ServiceRecord> {
  let record = readServiceRecord(state);
  if (record === undefined) throw transportError("not_running", false, "no_service_json");
  while (record.state === "starting" && alive(record.pid)) {
    if (Date.now() > deadline) throw transportError("starting", true);
    await sleep(100);
    record = readServiceRecord(state);
    if (record === undefined) throw transportError("not_running", false, "no_service_json");
  }
  return record;
}

/** What the CLI uses of an rpc session. */
export type Session = Pick<RpcSession, "bound" | "call" | "close">;

export interface ConnectOptions {
  /** The protocol this client names. Tests only: a CLI newer than the service. */
  readonly protocol?: number;
  /** Tests only: wraps the session, to record the calls or to lose a reply after it applied. */
  readonly wrap?: (session: Session) => Session;
  /**
   * One handshake, not tried again when the service does not answer: for doctor, which a person
   * runs when the service is silent, and which connects more than once.
   */
  readonly once?: boolean;
}

/** Connects to this install's service in rpc mode, or throws its `service_unavailable` body. */
export async function connectService(io: Io, options: ConnectOptions = {}): Promise<Session> {
  const deadline = Date.now() + STARTING_WAIT_MS;
  const state = stateDir(io);
  const record = await settledRecord(state, deadline);
  const path = record.endpoint?.path;
  if (typeof path !== "string" || path === "") {
    throw transportError("not_running", false, "no_endpoint");
  }
  let key: Uint8Array;
  try {
    key = parseKey(readFileSync(join(state, IPC_KEY), "utf8"));
  } catch {
    throw new AppError({
      code: "service_unavailable",
      message: `${PRODUCT_NAME}'s key cannot be read.`,
      hint: `Run: ${CLI_NAME} doctor`,
      data: { reason: "unreachable", retryable: false, detail: "key" },
    });
  }
  const pkg = io.env["TTASKS_PACKAGE"];
  let session: Session;
  try {
    session = await openRpc({
      path,
      key,
      client: {
        kind: "cli",
        version: CLI_BUILD.version,
        build: CLI_BUILD.build,
        pid: io.pid,
        package: pkg === undefined || pkg === "" ? null : pkg,
        tty: { stdin: io.tty.stdin, stdout: io.tty.stdout, stderr: io.tty.stderr },
      },
      context: { env: rpcContextEnv(io.env) },
      connectTimeoutMs: CONNECT_MS,
      answerWaitMs: options.once === true ? 0 : deadline - Date.now(),
      ...(options.protocol === undefined ? {} : { protocol: options.protocol }),
    });
  } catch (error) {
    // Only the handshake was sent: a service that closed it or let it run out sent no answer.
    if (error instanceof LocalError) {
      const reason = error.reason === "connection_lost" ? "no_answer" : error.reason;
      throw transportError(reason, error.retryable, error.detail);
    }
    throw transportError("unreachable", false, "connect_failed");
  }
  return options.wrap === undefined ? session : options.wrap(session);
}
