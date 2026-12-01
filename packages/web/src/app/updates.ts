// The update from inside the app, the page's half: what the service says of this install's
// version, the newer one its last check found and the latest attempt, shared by the side menu's
// one line and Settings > Updates. It is read when the page comes back to the front and every few
// minutes; while an update runs, every two seconds, also through the moment the service restarts
// and does not answer.
import { useMemo, useSyncExternalStore } from "react";
import { Refused, type Api } from "../api.ts";

export type Attempt =
  | { readonly state: "downloading" | "updating"; readonly to: string }
  | {
      readonly state: "updated";
      readonly from: string;
      readonly to: string;
      readonly attention: number;
    }
  | { readonly state: "failed"; readonly to: string; readonly message: string };

export interface UpdateView {
  /** Whether this install updates itself: one the installer made, from a release build. */
  readonly eligible: boolean;
  /** The switch, `[updates] check`. */
  readonly check: boolean;
  readonly installed: string | null;
  readonly checking: boolean;
  /** The last check's failure, in the service's words; null when it worked or none ran. */
  readonly checkFailed: string | null;
  readonly newer: string | null;
  readonly attempt: Attempt | null;
}

/** A background run an update would cut short: its task's reference, when it has one. */
export interface BlockingRun {
  readonly task: string | null;
}

export interface UpdatesState {
  readonly view: UpdateView | undefined;
  /** What Update met: runs at work, which the person may choose to wait for. */
  readonly runs: readonly BlockingRun[] | undefined;
  /** A call under way. */
  readonly pending: "check" | "switch" | "update" | undefined;
  /** Why the last call was refused, in the service's words. */
  readonly refused: string | undefined;
}

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function attemptOf(value: unknown): Attempt | null {
  if (!isRecord(value)) return null;
  const to = str(value["to"]) ?? "";
  if (value["state"] === "downloading" || value["state"] === "updating") {
    return { state: value["state"], to };
  }
  if (value["state"] === "updated") {
    const attention = typeof value["attention"] === "number" ? value["attention"] : 0;
    return { state: "updated", from: str(value["from"]) ?? "", to, attention };
  }
  if (value["state"] === "failed")
    return { state: "failed", to, message: str(value["message"]) ?? "" };
  return null;
}

/** The service's status, each field checked by its shape. */
export function viewOf(value: unknown): UpdateView | undefined {
  if (!isRecord(value)) return undefined;
  const checked = isRecord(value["checked"]) ? value["checked"] : null;
  const newer = isRecord(value["newer"]) ? str(value["newer"]["version"]) : null;
  return {
    eligible: value["eligible"] === true,
    check: value["check"] !== false,
    installed: str(value["installed"]),
    checking: value["checking"] === true,
    checkFailed:
      checked !== null && checked["ok"] === false ? (str(checked["message"]) ?? "") : null,
    newer,
    attempt: attemptOf(value["attempt"]),
  };
}

/** Whether an update runs now: the page then reads every two seconds. */
const running = (view: UpdateView | undefined) =>
  view?.attempt?.state === "downloading" || view?.attempt?.state === "updating";

/**
 * The version the side menu offers: a newer one, unless an update to it runs or just put it in
 * place. A failed attempt offers it again.
 */
export function offered(view: UpdateView | undefined): string | null {
  if (view === undefined || !view.eligible || view.newer === null) return null;
  const attempt = view.attempt;
  if (attempt !== null && attempt.state !== "failed" && attempt.to === view.newer) return null;
  return view.newer;
}

const EVERY_MS = 10 * 60_000;
const RUNNING_MS = 2_000;

class Store {
  #state: UpdatesState = {
    view: undefined,
    runs: undefined,
    pending: undefined,
    refused: undefined,
  };
  readonly #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Set from Update's start until the attempt shows: the service may restart meanwhile. */
  #starting = false;

  readonly api: Api;

  constructor(api: Api) {
    this.api = api;
  }

  get = (): UpdatesState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) {
      window.addEventListener("focus", this.read);
      this.read();
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size > 0) return;
      window.removeEventListener("focus", this.read);
      clearTimeout(this.#timer);
    };
  };

  #set(next: Partial<UpdatesState>): void {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
  }

  #next(): void {
    clearTimeout(this.#timer);
    if (this.#listeners.size === 0) return;
    const soon = this.#starting || running(this.#state.view);
    this.#timer = setTimeout(this.read, soon ? RUNNING_MS : EVERY_MS);
  }

  #take(value: unknown): void {
    const view = viewOf(value);
    if (view === undefined) return;
    if (view.attempt !== null) this.#starting = false;
    this.#set({ view });
  }

  read = (): void => {
    this.api.updatesCall("updates").then(
      (value) => {
        this.#take(value);
        this.#next();
      },
      // The service restarting during an update does not answer for a moment.
      () => {
        this.#next();
      },
    );
  };

  #call(pending: UpdatesState["pending"], call: () => Promise<unknown>): void {
    this.#set({ pending, refused: undefined });
    call()
      .then(
        (value) => {
          this.#take(value);
        },
        (error: unknown) => {
          this.#set({ refused: error instanceof Refused ? error.said : undefined });
          this.read();
        },
      )
      .finally(() => {
        this.#set({ pending: undefined });
      });
  }

  check = (): void => {
    this.#call("check", () => this.api.updatesCall("updates_check"));
  };

  setCheck = (on: boolean): void => {
    this.#call("switch", () => this.api.updatesCall("updates_switch", { check: on }));
  };

  /** Update; with `wait`, after the runs at work have finished. */
  update = (wait: boolean): void => {
    this.#set({ pending: "update", refused: undefined, runs: undefined });
    this.api
      .updatesCall("update", { wait })
      .then(
        (value) => {
          if (isRecord(value) && value["started"] === false && Array.isArray(value["runs"])) {
            this.#set({
              runs: value["runs"].map((run: unknown) => ({
                task: isRecord(run) ? str(run["task"]) : null,
              })),
            });
            return;
          }
          this.#starting = true;
          this.read();
        },
        (error: unknown) => {
          this.#set({ refused: error instanceof Refused ? error.said : undefined });
          this.read();
        },
      )
      .finally(() => {
        this.#set({ pending: undefined });
      });
  };
}

const stores = new WeakMap<Api, Store>();
const NONE: UpdatesState = {
  view: undefined,
  runs: undefined,
  pending: undefined,
  refused: undefined,
};
const noStore = {
  get: () => NONE,
  subscribe: () => () => undefined,
  check: () => undefined,
  setCheck: () => undefined,
  update: () => undefined,
};

/** The update's state and its actions; nothing on a page without a sign-in. */
export function useUpdates(api: Api | undefined) {
  const store = useMemo(() => {
    if (api === undefined) return noStore;
    let found = stores.get(api);
    if (found === undefined) {
      found = new Store(api);
      stores.set(api, found);
    }
    return found;
  }, [api]);
  const state = useSyncExternalStore(store.subscribe, store.get);
  return { ...state, check: store.check, setCheck: store.setCheck, update: store.update };
}
