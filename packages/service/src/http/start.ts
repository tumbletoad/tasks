// The browser's way into the service, as one running part of the hub: the grants table in
// service.sqlite, the port decision, the listener, the retry of a busy persisted port, and the
// block when another user holds or held the port. The hub starts it after the local endpoint is
// bound and before `ready`, reports `status()` in service.json and `service/status`, and stops it
// first in the drain (hub/service.ts).
import { PRODUCT_NAME } from "@ttasks/brand";
import { AppError } from "@ttasks/contracts";
import type { AboutView } from "@ttasks/contracts/about";
import { editMachineToml } from "../config/edit.ts";
import type { OpsHost } from "../ops/index.ts";
import { LinkService, type LinkOptions } from "../link/service.ts";
import {
  HttpApp,
  type AppOptions,
  type UiApps,
  type UiBackups,
  type UiDefaultSpace,
  type UiFolders,
  type UiMachine,
  type UiUpdates,
  type UiSpaces,
} from "./app.ts";
import type { HttpLog } from "./events.ts";
import type { Visibility } from "./feed.ts";
import { DurableGrants } from "./grants.ts";
import {
  osHolderCheck,
  osPeerCheck,
  osRedeemCheck,
  type HolderCheck,
  type PeerCheck,
  type RedeemCheck,
} from "./holders.ts";
import type { UiLaunchPort, UiRunPort } from "./launches.ts";
import { DEFAULT_HTTP_LIMITS, type HttpLimits } from "./limits.ts";
import { isTaken, listenHttp } from "./listener.ts";
import { blockedMessage } from "./messages.ts";
import { builtinUi, loadUiFolder, type UiBundle } from "./page.ts";
import {
  choosePort,
  PORT_RANGE,
  PORT_RETRY_MS,
  retryPort,
  type BoundListener,
  type PortFacts,
} from "./port.ts";
import { ServiceDb } from "./service-db.ts";
import { nodeHttpTimers, type StartHttpTimer } from "./timers.ts";

/** What service.json's `http` and `service/status` say. */
export interface HttpStatus {
  readonly host: "127.0.0.1";
  /** The port the UI is served on now; when blocked, the persisted port it is not served on. */
  readonly port: number | null;
  /** machine.toml's `[http] port`, when one is persisted. */
  readonly persisted: number | null;
  /** The persisted port was busy with this user's own process: a port for this run only. */
  readonly moved: boolean;
  /** `foreign_port_holder`: another user holds or held the port, so no UI is served. */
  readonly blocked: "foreign_port_holder" | null;
}

/** How the hub starts the listener. Every field has the product's default. Tests pass others. */
export interface HttpStart {
  /** A first start's candidates (7713 to 7733). Tests pass ports they own, or [0]. */
  readonly ports?: readonly number[];
  /** Write the chosen port to machine.toml (default true). */
  readonly persist?: boolean;
  readonly holders?: HolderCheck;
  readonly peerCheck?: PeerCheck;
  readonly redeemCheck?: RedeemCheck;
  readonly limits?: Partial<HttpLimits>;
  readonly timers?: StartHttpTimer;
  readonly now?: () => number;
  /** A steady clock in ms, for the Agent Monitor's pace and ages. Default: performance.now(). */
  readonly steady?: () => number;
  /** A built UI folder (packages/web), or a bundle. Default: page.ts's minimal shell. */
  readonly ui?: string | UiBundle;
  /** Which commits a feed subscriber sees (v1: all). */
  readonly visible?: Visibility;
  /** The installed version when it is not the one this service runs, for the page. Default: none. */
  readonly installed?: () => string | undefined;
  /** Where the phone's link listens and whom it lets in (link/service.ts). Tests pass loopback. */
  readonly link?: Pick<LinkOptions, "host" | "ports" | "addresses" | "peerAllowed" | "refuseMs">;
}

export interface HttpOptions extends HttpStart {
  readonly stateDir: string;
  readonly configDir: string;
  /** machine.toml's `[http] port`. */
  readonly configured: number | undefined;
  readonly key: Uint8Array;
  readonly instance: string;
  readonly build: { readonly version: string; readonly build: string };
  readonly ops: OpsHost;
  readonly db: ServiceDb;
  readonly grants: DurableGrants;
  readonly log: HttpLog;
  /** The machine's default space, which the page's Make default changes. */
  readonly defaults?: UiDefaultSpace;
  /** This machine's settings, which the page's Settings reads and changes. */
  readonly machine?: UiMachine;
  /** The update from inside the app, for Settings > About. */
  readonly updates?: UiUpdates;
  /** Where backups go, the backups found, and deleting them, for Settings > Backups. */
  readonly backups?: UiBackups;
  /** What Settings > About says of this computer. */
  readonly about?: () => Promise<AboutView>;
  /** New space and Open folder in the page. */
  readonly spaces?: UiSpaces;
  /** This machine's agent apps in the page. */
  readonly apps?: UiApps;
  /** The page's folder chooser. */
  readonly folders?: UiFolders;
  /** The status changed (a block, a move back): the hub rewrites service.json. */
  readonly onChange?: () => void;
  /**
   * The hub's launch service behind the page's tiles (launches.ts): the same launch machine per
   * space as the shim's claims, recovery and the sweep. Default: none, Copy only.
   */
  readonly launch?: UiLaunchPort;
  /** The service's background runs, which the page's Run starts (launches.ts). Default: none. */
  readonly runs?: UiRunPort;
  /** The Agent Monitor behind the Agents page (monitor/). Default: none, and no such part. */
  readonly monitor?: AppOptions["monitor"];
  /** The agent sessions TTasks holds, for the monitor's links to tasks. Default: none. */
  readonly held?: AppOptions["held"];
  /** The tasks' T3 Code threads, for the Agents page. Default: none. */
  readonly threads?: AppOptions["threads"];
  /** How long a running agent must be missed before it is not seen. Default: UNSEEN_MS. */
  readonly unseenMs?: number;
}

export interface RunningHttp {
  readonly app: HttpApp;
  /** The phone's link: its listener runs while a phone is paired or a code waits. */
  readonly link: LinkService;
  status(): HttpStatus;
  /** `ui/mint_code`: a code and the port to use it on, or the reason there is none. */
  mintCode(): { code: string; port: number; persisted: number | null; moved: boolean };
  /** `ttasks service port <n> [--reuse]`: machine.toml and the observations. */
  setPort(port: number, reuse: boolean): Promise<void>;
  close(): Promise<void>;
}

/** Opens service.sqlite and its grants table: before the local endpoint, which uses the table. */
export async function openGrants(
  stateDir: string,
  log: HttpLog,
): Promise<{ db: ServiceDb; grants: DurableGrants }> {
  const db = await ServiceDb.open(stateDir);
  try {
    const grants = await DurableGrants.open(db, {
      onFailure: () => {
        log({ ev: "http.grants_failed", stage: "write" });
      },
    });
    return { db, grants };
  } catch (error) {
    await db.close();
    throw error;
  }
}

const OS_WORD: Readonly<Partial<Record<NodeJS.Platform, "linux" | "windows" | "macos">>> = {
  linux: "linux",
  win32: "windows",
  darwin: "macos",
};

/** Starts the listener. Resolves with it bound, moved or blocked. */
export async function startHttp(options: HttpOptions): Promise<RunningHttp> {
  const limits: HttpLimits = { ...DEFAULT_HTTP_LIMITS, ...options.limits };
  const now = options.now ?? Date.now;
  const timers = options.timers ?? nodeHttpTimers;
  const peerCheck = options.peerCheck ?? osPeerCheck();
  const ui =
    options.ui === undefined
      ? builtinUi(options.build)
      : typeof options.ui === "string"
        ? loadUiFolder(options.ui, options.build)
        : options.ui;
  const app = new HttpApp({
    key: options.key,
    instance: options.instance,
    build: options.build,
    grants: options.grants,
    ops: options.ops,
    ui,
    log: options.log,
    limits,
    now,
    timers,
    redeemCheck: options.redeemCheck ?? osRedeemCheck(),
    ...(options.visible === undefined ? {} : { visible: options.visible }),
    ...(options.installed === undefined ? {} : { installed: options.installed }),
    ...(options.launch === undefined ? {} : { launch: options.launch }),
    ...(options.runs === undefined ? {} : { runs: options.runs }),
    ...(options.defaults === undefined ? {} : { defaults: options.defaults }),
    ...(options.machine === undefined ? {} : { machine: options.machine }),
    ...(options.updates === undefined ? {} : { updates: options.updates }),
    ...(options.backups === undefined ? {} : { backups: options.backups }),
    ...(options.about === undefined ? {} : { about: options.about }),
    ...(options.spaces === undefined ? {} : { spaces: options.spaces }),
    ...(options.apps === undefined ? {} : { apps: options.apps }),
    ...(options.folders === undefined ? {} : { folders: options.folders }),
    ...(options.monitor === undefined ? {} : { monitor: options.monitor }),
    ...(options.held === undefined ? {} : { held: options.held }),
    ...(options.threads === undefined ? {} : { threads: options.threads }),
    ...(options.unseenMs === undefined ? {} : { unseenMs: options.unseenMs }),
    ...(options.steady === undefined ? {} : { steady: options.steady }),
    phones: () => link,
  });
  // The phone's link shares the page's grants, operations, feed and runs: one process.
  const link: LinkService = new LinkService({
    ...options.link,
    stateDir: options.stateDir,
    grants: options.grants,
    ops: options.ops,
    feed: app.feed,
    launches: app.launches,
    log: options.log,
    now,
  });
  await link.start().catch(() => {
    options.log({ ev: "http.link_listen", outcome: "failed" });
  });
  const os = OS_WORD[process.platform] ?? "linux";
  const facts: PortFacts = {
    listen: async (port) => {
      try {
        return await listenHttp(app, port, peerCheck);
      } catch (error) {
        if (isTaken(error)) return "taken";
        throw error;
      }
    },
    holders: options.holders ?? osHolderCheck(),
    recorded: async (port) => (await options.db.observations(port)).length,
    record: (port, holders) =>
      options.db.recordHolders(
        port,
        new Date(now()),
        holders.map((h) => h.owner),
      ),
    persist: (port) =>
      options.persist === false ||
      editMachineToml(options.configDir, [{ op: "set", table: ["http"], key: "port", value: port }])
        .ok,
    checkFailed: () => {
      options.log({ ev: "http.holder_check_failed", os });
    },
    writeFailed: (stage) => {
      options.log({ ev: "http.port_write_failed", stage });
    },
  };

  let listener: BoundListener | undefined;
  let persisted: number | null = options.configured ?? null;
  let moved = false;
  let blocked = false;
  let retry: { clear(): void } | undefined;
  let closed = false;

  const block = () => {
    blocked = true;
    const revoked = app.block();
    options.log({ ev: "http.blocked", revoked });
  };

  // A listener that cannot be bound at all (no loopback address, say) leaves the service without
  // a UI, never without its socket: `ttasks open` and doctor then say the listener is not running.
  const choice = await choosePort(options.configured, facts, options.ports ?? PORT_RANGE).catch(
    () => undefined,
  );
  if (choice?.kind === "blocked") {
    persisted = choice.persisted;
    block();
  } else if (choice !== undefined) {
    listener = choice.listener;
    persisted = choice.persisted ?? null;
    moved = choice.kind === "moved";
  }
  options.log({
    ev: "http.listening",
    outcome:
      choice === undefined
        ? "none"
        : choice.kind === "blocked"
          ? "blocked"
          : choice.kind === "moved"
            ? "moved"
            : choice.first
              ? "first"
              : "persisted",
    moved,
  });

  // While moved, the persisted port is tried again every 60 s.
  const scheduleRetry = (target: number) => {
    let busy = false;
    const timer = timers({ kind: "port_retry", conn: undefined, ms: PORT_RETRY_MS }, () => {
      if (busy || closed) return;
      busy = true;
      void retryPort(target, facts)
        .then(async (outcome) => {
          if (closed) {
            if (outcome.kind === "moved_back") await outcome.listener.close();
            return;
          }
          options.log({ ev: "http.port_retry", outcome: outcome.kind });
          if (outcome.kind === "kept") {
            timer.refresh();
            return;
          }
          const old = listener;
          if (outcome.kind === "moved_back") {
            listener = outcome.listener;
            moved = false;
          } else {
            listener = undefined;
            block();
          }
          await old?.close();
          options.onChange?.();
        })
        .catch(() => {
          timer.refresh();
        })
        .finally(() => {
          busy = false;
        });
    });
    retry = timer;
  };
  if (moved && persisted !== null) scheduleRetry(persisted);

  const status = (): HttpStatus => ({
    host: "127.0.0.1",
    port: blocked ? persisted : (listener?.port ?? null),
    persisted,
    moved,
    blocked: blocked ? "foreign_port_holder" : null,
  });

  return {
    app,
    link,
    status,
    mintCode: () => {
      if (blocked) {
        throw new AppError({
          code: "service_unavailable",
          message: blockedMessage(persisted),
          hint: "ttasks service port <n>",
          data: { reason: "ui_blocked", retryable: false },
        });
      }
      if (listener === undefined) {
        throw new AppError({
          code: "service_unavailable",
          message: `${PRODUCT_NAME}'s UI listener is not running.`,
          hint: "Run: ttasks doctor",
          data: { reason: "ui_unavailable", retryable: false },
        });
      }
      return { code: app.mintCode(), port: listener.port, persisted, moved };
    },
    setPort: async (port, reuse) => {
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new AppError({
          code: "invalid_input",
          message: "A port is a number from 1024 to 65535.",
          data: { issues: [{ path: "port", message: "Out of range" }] },
        });
      }
      const recorded = (await options.db.observations(port)).length > 0;
      if ((recorded || (blocked && port === persisted)) && !reuse) {
        throw new AppError({
          code: "invalid_input",
          message: `Another user held port ${String(port)}. Choosing it again needs --reuse.`,
          hint: `ttasks service port ${String(port)} --reuse`,
          data: { issues: [{ path: "reuse", message: "Required for this port" }] },
        });
      }
      const edited = editMachineToml(options.configDir, [
        { op: "set", table: ["http"], key: "port", value: port },
      ]);
      if (!edited.ok) {
        throw new AppError({
          code: "invalid_input",
          message: `${PRODUCT_NAME}'s machine.toml could not take the port (${edited.reason}).`,
          hint: "Fix machine.toml, or set [http] port there by hand.",
          data: { reason: edited.reason },
        });
      }
      await options.db.clearObservations();
    },
    close: async () => {
      closed = true;
      retry?.clear();
      await link.close();
      app.closeAll();
      await listener?.close();
      listener = undefined;
    },
  };
}
