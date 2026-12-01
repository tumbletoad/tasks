// The update from inside the app, the service's half: it asks for the newest release by itself
// (one minute after it starts, then every six hours, through `ttasks update --check`'s code), and
// starts the updater that exists when the person presses Update. Only an install the installer
// made checks, from a build that trusts the pinned release keys: not a run from source, not a test
// install. One switch, `[updates] check` in machine.toml, turns the check off.
//
// The update itself runs OUTSIDE the service, because it stops and restarts it: under systemd as
// a transient user unit (`systemd-run --user`) whose output goes nowhere, since the updater's words
// can name spaces; otherwise as a detached process. It is the command line's own `ttasks update
// --yes`, which records its attempt as it goes (version/attempt.ts): the page reads that record on
// every status request, also after the service it asked has given way to the new one.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setGlobalProxyFromEnv } from "node:http";
import { join } from "node:path";
import { PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { AppError } from "@ttasks/contracts";
import { commitEdit, prepareEditOf, type Edit } from "../config/edit.ts";
import type { RunBlocker } from "../runs/service.ts";
import {
  processRuns,
  readAttempt,
  viewAttempt,
  writeAttempt,
  type Attempt,
  type AttemptView,
} from "../version/attempt.ts";
import { commandFolder } from "../version/folder.ts";
import { readJournal } from "../version/journal.ts";
import type { LatestRelease, ReleaseSource } from "../version/latest.ts";
import { currentVersion } from "../version/switch.ts";
import { checkLatest } from "../version/installed.ts";
import type { HostFacts } from "./paths.ts";
import type { Logger, Manager } from "./log.ts";

/** When the first check runs after the start, and how often after it. */
export const FIRST_CHECK_MS = 60_000;
export const CHECK_EVERY_MS = 6 * 60 * 60_000;

/** What Settings > Updates and the side menu's foot show. */
export interface UpdateStatus {
  /** Whether this install checks at all: one the installer made, from a release build. */
  readonly eligible: boolean;
  /** The version this service runs: the one to name when no installed version is known. */
  readonly running: string;
  /** The switch, `[updates] check`. */
  readonly check: boolean;
  /** The version current names. */
  readonly installed: string | null;
  /** The last check: when, and what it found or why it failed; null before the first. */
  readonly checked:
    | { readonly at: string; readonly ok: true }
    | { readonly at: string; readonly ok: false; readonly message: string }
    | null;
  /** A check is under way now. */
  readonly checking: boolean;
  /** The newer release the last check found. */
  readonly newer: { readonly version: string; readonly page: string | null } | null;
  /** The latest update attempt, as the page shows it. */
  readonly attempt: AttemptView | null;
}

/** Starts the updater outside the service. Resolves once it runs; rejects when it could not. */
export type HandOver = (command: string, args: readonly string[]) => Promise<void>;

export interface UpdatesOptions {
  readonly facts: HostFacts;
  /** The install's root and state folder, and the folder of machine.toml. */
  readonly root: string;
  readonly state: string;
  readonly configDir: string;
  readonly platform: NodeJS.Platform;
  readonly eligible: boolean;
  /** The version this service runs. */
  readonly running: string;
  /** machine.toml's `[updates] check` at the start. */
  readonly check: boolean;
  readonly manager: Manager;
  readonly log: Logger;
  /** The background runs an update would cut short. */
  readonly blocking: () => Promise<readonly RunBlocker[]>;
  /** Tests: a release of their own, the hand-over, the clock and the timers' delays. */
  readonly source?: ReleaseSource;
  readonly handOver?: HandOver;
  readonly now?: () => Date;
  readonly firstMs?: number;
  readonly everyMs?: number;
}

/** What Update answers: started, or the runs it would cut short (nothing started). */
export type StartAnswer =
  | { readonly started: true; readonly attempt: string }
  | { readonly started: false; readonly runs: readonly RunBlocker[] };

export class Updates {
  readonly #o: UpdatesOptions;
  #check: boolean;
  #checked: UpdateStatus["checked"] = null;
  #newer: LatestRelease | undefined;
  #checking: Promise<void> | undefined;
  #timer: NodeJS.Timeout | undefined;
  /** An Update being taken, from the press until its accepted record is written or it ends. */
  #pressing = false;

  constructor(options: UpdatesOptions) {
    this.#o = options;
    this.#check = options.check;
  }

  /** Starts the checks: the first after FIRST_CHECK_MS, then every CHECK_EVERY_MS. */
  start(): void {
    this.#schedule(this.#o.firstMs ?? FIRST_CHECK_MS);
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #schedule(ms: number): void {
    this.stop();
    if (!this.#o.eligible || !this.#check) return;
    this.#timer = setTimeout(() => {
      void this.checkNow().finally(() => {
        if (this.#check) this.#schedule(this.#o.everyMs ?? CHECK_EVERY_MS);
      });
    }, ms);
    this.#timer.unref();
  }

  /** One check now ("Check again"), or the one under way. */
  checkNow(): Promise<void> {
    if (!this.#o.eligible) return Promise.resolve();
    this.#checking ??= (async () => {
      try {
        setGlobalProxyFromEnv(process.env);
        const found = await checkLatest({ facts: this.#o.facts }, this.#o.source);
        this.#newer = found.newer;
        this.#checked = { at: this.#nowIso(), ok: true };
        this.#o.log.log("update.checked", { ok: true, newer: found.newer !== undefined });
      } catch (error) {
        this.#checked = {
          at: this.#nowIso(),
          ok: false,
          message: error instanceof Error ? error.message : "The check failed.",
        };
        this.#o.log.log("update.checked", { ok: false, newer: false });
      } finally {
        this.#checking = undefined;
      }
    })();
    return this.#checking;
  }

  #nowIso(): string {
    return (this.#o.now?.() ?? new Date()).toISOString();
  }

  #clock(): number {
    return (this.#o.now?.() ?? new Date()).getTime();
  }

  /** The status the page shows, with the attempt record read now. */
  status(): UpdateStatus {
    const current = currentVersion(this.#o.root, this.#o.platform) ?? null;
    // The record is the one source of what an attempt does: written as accepted before the
    // updater starts, which then takes it over by its ID.
    const record = readAttempt(this.#o.state);
    const attempt: AttemptView | null =
      record === undefined
        ? null
        : viewAttempt(record, {
            running: processRuns,
            journal: readJournal(this.#o.state).kind !== "none",
            current: current ?? undefined,
            repair: `${PRODUCT_ID} update`,
            at: this.#clock(),
          });
    const newer = this.#newer;
    return {
      eligible: this.#o.eligible,
      running: this.#o.running,
      check: this.#check,
      installed: current,
      checked: this.#checked,
      checking: this.#checking !== undefined,
      // A release that has become the installed one is no longer offered.
      newer:
        newer === undefined || newer.version === current
          ? null
          : { version: newer.version, page: newer.page ?? null },
      attempt,
    };
  }

  /** The switch: machine.toml's `[updates] check`, which is on unless it says false. */
  setCheck(on: unknown): UpdateStatus {
    if (typeof on !== "boolean") {
      throw new AppError({
        code: "invalid_input",
        message: "The check is on or off.",
        data: { issues: [{ path: "check", message: "true or false" }] },
      });
    }
    const prepared = prepareEditOf(this.#o.configDir, (): Edit[] =>
      on
        ? [{ op: "unset", table: ["updates"], key: "check" }]
        : [{ op: "set", table: ["updates"], key: "check", value: false }],
    );
    if (!prepared.ok || !commitEdit(prepared.edit).ok) {
      throw new AppError({
        code: "invalid_input",
        message: "machine.toml could not be changed, so the check stays as it was.",
        hint: "Run ttasks doctor.",
      });
    }
    this.#check = on;
    this.#o.log.log("config.updates_set", { check: on });
    if (on) {
      void this.checkNow();
      this.#schedule(this.#o.everyMs ?? CHECK_EVERY_MS);
    } else {
      this.stop();
    }
    return this.status();
  }

  /**
   * Update: the newer release the last check found, installed by the updater that exists, which
   * this service starts outside itself. With background runs working, nothing starts unless the
   * person chose to wait for them (`wait`): the updater then waits up to 15 minutes, and gives the
   * update up with nothing changed when they have not finished. It never stops them.
   */
  async update(wait: unknown): Promise<StartAnswer> {
    const newer = this.#newer;
    if (!this.#o.eligible || newer === undefined) {
      throw new AppError({
        code: "conflict",
        message: "No newer version is known. Check again first.",
        data: { retryable: true },
      });
    }
    const status = this.status().attempt;
    if (this.#pressing || status?.state === "downloading" || status?.state === "updating") {
      throw new AppError({ code: "conflict", message: "An update is already under way." });
    }
    // Taken before the first wait: a second press meanwhile is refused, not a second updater.
    this.#pressing = true;
    try {
      if (wait !== true) {
        const runs = await this.#o.blocking();
        if (runs.length > 0) return { started: false, runs };
      }
      const id = randomBytes(8).toString("hex");
      const accepted: Attempt = {
        id,
        from: this.status().installed ?? "",
        to: newer.version,
        pid: 0,
        started_at: this.#nowIso(),
        phase: "accepted",
      };
      // Recorded before the updater starts: whatever it does next, its result or its reason lands
      // against this ID (settleAttempt), also across a restart of this service.
      writeAttempt(this.#o.state, accepted);
      const exe = this.#o.platform === "win32" ? `${PRODUCT_ID}w.exe` : PRODUCT_ID;
      const command = join(commandFolder(this.#o.root), exe);
      const handOver = this.#o.handOver ?? osHandOver(this.#o.manager, id);
      try {
        await handOver(command, ["update", "--yes", "--attempt", id]);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        this.#o.log.log("update.hand_over_failed", code === undefined ? {} : { code });
        const message = "The update could not be started, so nothing was changed.";
        writeAttempt(this.#o.state, { ...accepted, phase: "done", outcome: "failed", message });
        throw new AppError({
          code: "service_unavailable",
          message,
          hint: `Run ${PRODUCT_ID} update in a terminal.`,
          data: { reason: "update_not_started", retryable: true },
        });
      }
      this.#o.log.log("update.handed_over", {
        how: this.#o.manager === "systemd" ? "systemd" : "detached",
      });
      return { started: true, attempt: id };
    } finally {
      this.#pressing = false;
    }
  }
}

/**
 * The hand-over of the operating system: under systemd a transient user unit, which outlives the
 * service's own stop and whose output stays out of the journal; systemd-run returns once the
 * updater has been executed (Type=exec), so a program that cannot start is a failed hand-over.
 * Otherwise a detached process, which a stop of the service does not reach.
 */
export function osHandOver(manager: Manager, id: string): HandOver {
  return (command, args) =>
    new Promise((resolve, reject) => {
      const systemd = manager === "systemd";
      const child = systemd
        ? spawn(
            "systemd-run",
            [
              "--user",
              "--collect",
              "--quiet",
              `--unit=${PRODUCT_ID}-update-${id}`,
              // Without one, systemd logs the command line as the unit's description.
              `--description=${PRODUCT_NAME} update`,
              "--property=Type=exec",
              "--property=StandardOutput=null",
              "--property=StandardError=null",
              "--",
              command,
              ...args,
            ],
            { stdio: ["ignore", "ignore", "pipe"] },
          )
        : spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
      child.once("error", reject);
      if (systemd) {
        // What systemd-run says goes into the error only, for whoever reads it (a test); the
        // service logs the exit code alone (update.hand_over_failed).
        let said = "";
        child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
          if (said.length < 4096) said += chunk;
        });
        child.once("close", (code) => {
          if (code === 0) resolve();
          else
            reject(
              Object.assign(
                new Error(`systemd-run exited ${String(code)}: ${said.trim() || "(nothing said)"}`),
                { code: `EXIT_${String(code)}` },
              ),
            );
        });
      } else {
        child.once("spawn", () => {
          child.unref();
          resolve();
        });
      }
    });
}
