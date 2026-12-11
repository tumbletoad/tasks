// The update from inside the app, the page's half. The page holds the service's status as last
// read, shown as it is, and one state of its own: Update pressed, not confirmed yet, until a
// status names the attempt the service accepted. It reads once when the page comes to the front;
// while Settings > About is in sight and waits for something (a start, an update, a check), it
// reads every two seconds. A service that answers with another build is the update's end: the
// page stops reading and offers Reload.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Refused, StaleBuild, type Api } from "../api.ts";

type Attempt =
  | { readonly id: string; readonly state: "downloading" | "updating"; readonly to: string }
  | {
      readonly id: string;
      readonly state: "updated";
      readonly from: string;
      readonly to: string;
      readonly attention: number;
    }
  | {
      readonly id: string;
      readonly state: "failed";
      readonly to: string;
      readonly message: string;
    };

/** The last check: when, and whether it worked; null before the first. */
type Checked =
  | { readonly at: number; readonly ok: true }
  | { readonly at: number; readonly ok: false; readonly message: string };

export interface UpdateView {
  /** Whether this install updates itself: one the installer made, from a release build. */
  readonly eligible: boolean;
  /** The version the service runs, and the one installed when the service knows it. */
  readonly running: string;
  readonly installed: string | null;
  /** The switch, `[updates] check`. */
  readonly check: boolean;
  readonly checked: Checked | null;
  readonly checking: boolean;
  readonly newer: string | null;
  readonly attempt: Attempt | null;
}

/** What the last press or call answered, when it was not a status: runs at work, or a refusal. */
type Answer =
  | { readonly kind: "runs"; readonly tasks: readonly string[]; readonly count: number }
  | {
      readonly kind: "refused";
      /** The service's words; none when it did not answer. */
      readonly said: string | undefined;
      /** The attempt the status named then: a later one takes the place of these words. */
      readonly attempt: string | null;
    };

export interface UpdatesState {
  readonly view: UpdateView | undefined;
  /** Update pressed, not confirmed yet: null while the call is out, then the accepted ID. */
  readonly pressed: string | null | undefined;
  readonly answer: Answer | undefined;
  /** Check now or the switch, while its call is out. */
  readonly calling: "check" | "switch" | undefined;
  /** The service runs another build now: the update is done, and this page is the old one. */
  readonly replaced: boolean;
}

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function attemptOf(value: unknown): Attempt | null {
  if (!isRecord(value)) return null;
  const id = str(value["id"]) ?? "";
  const to = str(value["to"]) ?? "";
  const state = value["state"];
  if (state === "downloading" || state === "updating") return { id, state, to };
  if (state === "updated") {
    const attention = typeof value["attention"] === "number" ? value["attention"] : 0;
    return { id, state, from: str(value["from"]) ?? "", to, attention };
  }
  if (state === "failed") return { id, state, to, message: str(value["message"]) ?? "" };
  return null;
}

function checkedOf(value: unknown): Checked | null {
  if (!isRecord(value)) return null;
  const at = Date.parse(str(value["at"]) ?? "");
  if (Number.isNaN(at)) return null;
  return value["ok"] === false
    ? { at, ok: false, message: str(value["message"]) ?? "" }
    : { at, ok: true };
}

/** The service's status, each field checked by its shape. */
export function viewOf(value: unknown): UpdateView | undefined {
  if (!isRecord(value)) return undefined;
  return {
    eligible: value["eligible"] === true,
    running: str(value["running"]) ?? "",
    installed: str(value["installed"]),
    check: value["check"] !== false,
    checked: checkedOf(value["checked"]),
    checking: value["checking"] === true,
    newer: isRecord(value["newer"]) ? str(value["newer"]["version"]) : null,
    attempt: attemptOf(value["attempt"]),
  };
}

/** Whether an update runs now, by the service's record. */
export const updating = (view: UpdateView | undefined): boolean =>
  view?.attempt?.state === "downloading" || view?.attempt?.state === "updating";

/**
 * The version the side menu offers: a newer one while the person lets the app look for them, and
 * no update to it runs or just put it in place. A failed attempt offers it again, and so does one
 * that a rollback has undone since.
 */
export function offered(view: UpdateView | undefined): string | null {
  if (view === undefined || !view.eligible || !view.check || view.newer === null) return null;
  const attempt = view.attempt;
  if (attempt?.to === view.newer && (updating(view) || attempt.to === view.installed)) return null;
  return view.newer;
}

const SOON_MS = 2_000;
const EMPTY: UpdatesState = {
  view: undefined,
  pressed: undefined,
  answer: undefined,
  calling: undefined,
  replaced: false,
};

class Store {
  readonly api: Api;
  #state = EMPTY;
  readonly #listeners = new Set<() => void>();
  /** How many of About's updates are in sight: only they read every two seconds. */
  #watching = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(api: Api) {
    this.api = api;
  }

  get = (): UpdatesState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) {
      document.addEventListener("visibilitychange", this.#front);
      window.addEventListener("focus", this.#front);
      this.read();
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size > 0) return;
      document.removeEventListener("visibilitychange", this.#front);
      window.removeEventListener("focus", this.#front);
      clearTimeout(this.#timer);
    };
  };

  /** About's updates in sight; the returned function ends it. */
  watch = (): (() => void) => {
    this.#watching += 1;
    this.#soon();
    return () => {
      this.#watching -= 1;
      clearTimeout(this.#timer);
    };
  };

  #front = (): void => {
    if (document.visibilityState === "visible") this.read();
  };

  #set(next: Partial<UpdatesState>): void {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
  }

  /** The next read in two seconds, while About's updates in sight wait for something. */
  #soon(): void {
    clearTimeout(this.#timer);
    const s = this.#state;
    const waiting = s.pressed !== undefined || updating(s.view) || s.view?.checking === true;
    if (this.#watching === 0 || s.replaced || !waiting) return;
    if (document.visibilityState !== "visible") return;
    this.#timer = setTimeout(this.read, SOON_MS);
  }

  #take(value: unknown): void {
    const view = viewOf(value);
    if (view === undefined) return;
    const pressed = this.#state.pressed;
    const confirmed = typeof pressed === "string" && view.attempt?.id === pressed;
    this.#set({ view, ...(confirmed ? { pressed: undefined } : {}) });
  }

  /** A call that failed: the end of the update when the service runs another build. */
  #failed(error: unknown, extra: Partial<UpdatesState> = {}): void {
    if (error instanceof StaleBuild) {
      this.#set({ replaced: true, pressed: undefined, calling: undefined });
      return;
    }
    this.#set({
      answer: {
        kind: "refused",
        said: error instanceof Refused ? error.said : undefined,
        attempt: this.#state.view?.attempt?.id ?? null,
      },
      ...extra,
    });
  }

  read = (): void => {
    if (this.#state.replaced) return;
    this.api.updatesCall("updates").then(
      (value) => {
        this.#take(value);
        this.#soon();
      },
      (error: unknown) => {
        // A service restarting during an update does not answer for a moment: read again.
        if (error instanceof StaleBuild) this.#failed(error);
        else this.#soon();
      },
    );
  };

  /** Settles as the service answered; a refusal is in the state too, for the page to show. */
  async #call(calling: "check" | "switch", call: () => Promise<unknown>): Promise<void> {
    this.#set({ calling, answer: undefined });
    try {
      const value = await call();
      this.#set({ calling: undefined });
      this.#take(value);
      this.#soon();
    } catch (error: unknown) {
      this.#failed(error, { calling: undefined });
      throw error;
    }
  }

  check = (): void => {
    this.#call("check", () => this.api.updatesCall("updates_check")).catch(() => undefined);
  };

  setCheck = (on: boolean): Promise<void> =>
    this.#call("switch", () => this.api.updatesCall("updates_switch", { check: on }));

  /** Update; with `wait`, once the runs at work have finished. */
  update = (wait: boolean): void => {
    this.#set({ pressed: null, answer: undefined });
    this.api.updatesCall("update", { wait }).then(
      (value) => {
        if (isRecord(value) && value["started"] === false && Array.isArray(value["runs"])) {
          const runs: unknown[] = value["runs"];
          const tasks = runs.flatMap((run) => {
            const task = isRecord(run) ? str(run["task"]) : null;
            return task === null ? [] : [task];
          });
          this.#set({ pressed: undefined, answer: { kind: "runs", tasks, count: runs.length } });
          return;
        }
        this.#set({ pressed: isRecord(value) ? (str(value["attempt"]) ?? "") : "" });
        this.read();
      },
      (error: unknown) => {
        this.#failed(error, { pressed: undefined });
        this.read();
      },
    );
  };
}

const stores = new WeakMap<Api, Store>();
const noStore = {
  get: () => EMPTY,
  subscribe: () => () => undefined,
  watch: () => () => undefined,
  check: () => undefined,
  setCheck: () => Promise.resolve(),
  update: () => undefined,
};

function storeOf(api: Api | undefined) {
  if (api === undefined) return noStore;
  let found = stores.get(api);
  if (found === undefined) {
    found = new Store(api);
    stores.set(api, found);
  }
  return found;
}

/** The update's state and its actions; nothing on a page without a sign-in. */
export function useUpdates(api: Api | undefined, { inSight = false } = {}) {
  const store = useMemo(() => storeOf(api), [api]);
  const state = useSyncExternalStore(store.subscribe, store.get);
  useEffect(() => (inSight ? store.watch() : undefined), [store, inSight]);
  return { ...state, check: store.check, setCheck: store.setCheck, update: store.update };
}
