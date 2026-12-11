// The machine's spaces, those closed on it, and its default space, through the service's
// `/api/v1/space/list` and `/api/v1/space/default`. The default decides what a new tab opens and
// where an agent works that no Open started: a tab that shows a space keeps it, whatever the default
// becomes. Every answer is checked by its shape before the page uses it.
import { TUTORIAL_SPACE } from "@ttasks/brand";
import { LANDING, type View } from "@ttasks/client/today";
import type { Api } from "../api.ts";
import { SPACE_ID } from "../route.ts";

/** The button that gets a space out of a state that is not open (WayOut.tsx). */
export type PageWay = "again" | "upgrade" | "recover" | "restore";

export interface SpaceItem {
  readonly id: string;
  readonly name: string;
  /** `open`, `read_only`, `opening`, `unavailable`, …. */
  readonly state: string;
  /** Why it is read-only or unavailable: a fixed word, such as `needs_recovery`. */
  readonly reason?: string;
  /** Why it is read-only or not open, and what to do, in the service's words. */
  readonly message?: string;
  /** Why its backups are not working, while it is open: a fixed word, such as `disk_full`. */
  readonly backup?: string;
  /** A restored copy not claimed: when it was restored, and the backup file it came from. */
  readonly restored?: { readonly at: string; readonly backup?: string };
  /** Its folder, as the person reads it (the home as `~`). */
  readonly folder?: string;
  /** The copy it is served as, while it is served: what a call about that copy names. */
  readonly copy?: string;
  /** The button that gets it out of its state, where one press does. */
  readonly action?: PageWay;
  /** It comes with the app (the tutorial, a test build's demo and sample): none of the person's. */
  readonly shipped?: true;
}

/** A space closed on this computer: Open again opens its folder. */
interface ClosedItem {
  readonly id: string;
  readonly name: string;
  /** As the person reads it (the home as `~`). */
  readonly folder: string;
  readonly shipped?: true;
}

/** An entry of a space as a list shows it: its space, and its folder as the list shows it. */
export interface ShownEntry {
  readonly space: string;
  readonly folder: string;
  readonly name: string | undefined;
}

/** A space that never opened: it has no name yet, and its ID only as its entry names it. */
export interface UnopenedSpace {
  readonly id?: string;
  readonly state: string;
  readonly reason?: string;
  readonly message?: string;
  readonly folder?: string;
  readonly action?: PageWay;
}

export interface SpaceList {
  readonly spaces: readonly SpaceItem[];
  readonly unopened: readonly UnopenedSpace[];
  readonly closed: readonly ClosedItem[];
  /** The machine's default space, or null when it has none. */
  readonly default: string | null;
}

const REASON = /^[a-z_]{1,40}$/u;

const isWay = (value: unknown): value is PageWay =>
  value === "again" || value === "upgrade" || value === "recover" || value === "restore";
const COPY = /^[0-9a-f]{24}$/u;

/**
 * The space as a command names it: its name, which means the one folder that serves it, quoted when
 * a shell would split it; its ID when no quoting is safe.
 */
export function commandWord(name: string, id: string): string {
  if (/^[\p{L}\p{N}._-]+$/u.test(name)) return name;
  return /^[\p{L}\p{N} ._-]+$/u.test(name) ? `"${name}"` : id;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The view a space opens at from a list of spaces: the tutorial's steps stand in Open. */
export const landingViewOf = (name: string): View => (name === TUTORIAL_SPACE ? "open" : LANDING);

/** Whether a space can be shown now: open, or read-only. */
export const isServed = (space: SpaceItem | UnopenedSpace): boolean =>
  space.state === "open" || space.state === "read_only";

/** Whether a space of `list` is still opening, so the list changes by itself. */
export const stillOpening = (list: SpaceList): boolean =>
  [...list.spaces, ...list.unopened].some((s) => s.state === "opening");

/** A space the person cannot open now, and what to tell them. */
export interface NotOpen {
  readonly id?: string;
  readonly name?: string;
  /** The copy a claim takes, for a space Use it on this computer is offered for. */
  readonly usable?: string;
  readonly folder?: string;
  readonly action?: PageWay;
  /**
   * The space is open from this other folder: the entry is an old one, which no way out is for and
   * Forget takes off the list.
   */
  readonly openFrom?: string;
  /** `opening`, or another word when the service gave no words of its own. */
  readonly why: string;
  /** Why, and what to do, in the service's words. */
  readonly message?: string;
}

/** What to tell the person of `s`, which they cannot open or see now. */
export const noteOf = (s: SpaceItem | UnopenedSpace): NotOpen => ({
  why: s.state === "opening" ? "opening" : (s.reason ?? "other"),
  ...(s.message === undefined ? {} : { message: s.message }),
  ...(s.id === undefined ? {} : { id: s.id }),
  ...(s.folder === undefined ? {} : { folder: s.folder }),
  ...(s.action === undefined ? {} : { action: s.action }),
});

/** The spaces of `list` that are not open now, named ones first. */
export function notOpen(list: SpaceList): NotOpen[] {
  return [
    ...list.spaces
      .filter((s) => !isServed(s))
      .map((s) => ({
        ...(s.name === "" ? {} : { name: s.name }),
        ...(s.copy !== undefined && usableHere(s, undefined) ? { usable: s.copy } : {}),
        ...noteOf(s),
      })),
    ...list.unopened
      .filter((s) => !isServed(s))
      .map((s): NotOpen => {
        const open = list.spaces.find((other) => other.id === s.id && isServed(other));
        if (open?.folder === undefined) return noteOf(s);
        return {
          why: s.reason ?? "other",
          ...(s.id === undefined ? {} : { id: s.id }),
          ...(s.folder === undefined ? {} : { folder: s.folder }),
          name: open.name,
          openFrom: open.folder,
        };
      }),
  ];
}

/**
 * Whether Use it on this computer is offered for `space` as a tab shows `copy` (none: whatever copy
 * is listed): another computer, or an earlier install, used it last, and it is read-only here, or
 * not open while it waits for its upgrade.
 */
export const usableHere = (space: SpaceItem | undefined, copy: string | undefined): boolean =>
  (space?.state === "read_only" || space?.state === "unavailable") &&
  space.reason === "not_authority" &&
  space.copy !== undefined &&
  (copy === undefined || copy === space.copy);

/** An open space whose backups are not working, and the word that picks what to tell them. */
export interface BackupTrouble {
  readonly id: string;
  readonly name: string;
  readonly why: string;
}

/** The open spaces of `list` whose backups are not working. */
export const backupTrouble = (list: SpaceList): BackupTrouble[] =>
  list.spaces.flatMap((s) =>
    s.state === "open" && s.backup !== undefined ? [{ id: s.id, name: s.name, why: s.backup }] : [],
  );

async function result(api: Api, path: string, input: unknown): Promise<unknown> {
  const reply = await api.post(path, JSON.stringify(input));
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.body) as unknown;
  } catch {
    parsed = undefined;
  }
  if (reply.status !== 200 || !isRecord(parsed) || !("result" in parsed)) {
    throw new Error(`The service answered ${String(reply.status)}`);
  }
  return parsed["result"];
}

export async function listSpaces(api: Api): Promise<SpaceList> {
  const value = await result(api, "/api/v1/space/list", {});
  if (!isRecord(value) || !Array.isArray(value["spaces"])) throw new Error("No space list");
  const reasonOf = (s: Record<string, unknown>) => {
    const reason = s["reason"];
    const message = s["message"];
    const action = s["action"];
    return {
      ...(typeof reason === "string" && REASON.test(reason) ? { reason } : {}),
      ...(typeof message === "string" && message.length <= 2000 ? { message } : {}),
      ...(isWay(action) ? { action } : {}),
    };
  };
  const backupOf = (s: Record<string, unknown>) => {
    const backup = s["backup"];
    return typeof backup === "string" && REASON.test(backup) ? { backup } : {};
  };
  const restoredOf = (s: Record<string, unknown>) => {
    const restored = s["restored"];
    if (!isRecord(restored) || typeof restored["at"] !== "string") return {};
    const file = restored["backup"];
    return {
      restored: {
        at: restored["at"],
        ...(typeof file === "string" ? { backup: file } : {}),
      },
    };
  };
  const shippedOf = (s: Record<string, unknown>) =>
    s["shipped"] === true ? { shipped: true as const } : {};
  const placeOf = (s: Record<string, unknown>) => {
    const folder = s["folder"];
    const copy = s["copy"];
    return {
      ...(typeof folder === "string" ? { folder } : {}),
      ...(typeof copy === "string" && COPY.test(copy) ? { copy } : {}),
    };
  };
  const listed = value["spaces"].flatMap((s): SpaceItem[] =>
    isRecord(s) &&
    typeof s["id"] === "string" &&
    SPACE_ID.test(s["id"]) &&
    typeof s["name"] === "string" &&
    typeof s["state"] === "string"
      ? [
          {
            id: s["id"],
            name: s["name"],
            state: s["state"],
            ...reasonOf(s),
            ...backupOf(s),
            ...restoredOf(s),
            ...placeOf(s),
            ...shippedOf(s),
          },
        ]
      : [],
  );
  // The person's own spaces before those that come with the app, on every screen that lists them.
  const spaces = [
    ...listed.filter((s) => s.shipped !== true),
    ...listed.filter((s) => s.shipped === true),
  ];
  const unopened = (Array.isArray(value["unopened"]) ? value["unopened"] : []).flatMap(
    (s): UnopenedSpace[] =>
      isRecord(s) && typeof s["state"] === "string"
        ? [
            {
              ...(typeof s["id"] === "string" && SPACE_ID.test(s["id"]) ? { id: s["id"] } : {}),
              state: s["state"],
              ...reasonOf(s),
              ...(typeof s["folder"] === "string" ? { folder: s["folder"] } : {}),
            },
          ]
        : [],
  );
  const closed = (Array.isArray(value["closed"]) ? value["closed"] : []).flatMap(
    (s): ClosedItem[] =>
      isRecord(s) &&
      typeof s["id"] === "string" &&
      SPACE_ID.test(s["id"]) &&
      typeof s["name"] === "string" &&
      typeof s["folder"] === "string"
        ? [{ id: s["id"], name: s["name"], folder: s["folder"], ...shippedOf(s) }]
        : [],
  );
  const chosen = value["default"];
  return {
    spaces,
    unopened,
    closed,
    default: typeof chosen === "string" && SPACE_ID.test(chosen) ? chosen : null,
  };
}

/** Make default: the machine's default space becomes `space`. Resolves with it. */
export async function makeDefault(api: Api, space: string): Promise<string> {
  const value = await result(api, "/api/v1/space/default", { space });
  const made = isRecord(value) ? value["default"] : undefined;
  if (typeof made !== "string" || made !== space) throw new Error("The default did not change");
  return made;
}

/**
 * The space a new tab opens: the machine's default when it is served; when the machine
 * has no default, its one served space. A default that is not served is never replaced by another
 * space, and several spaces without a default leave the choice to the person.
 */
export function landingSpace(list: SpaceList): string | undefined {
  if (list.default !== null) {
    const chosen = list.spaces.find((s) => s.id === list.default);
    return chosen !== undefined && isServed(chosen) ? chosen.id : undefined;
  }
  const served = list.spaces.filter(isServed);
  return served.length === 1 ? served[0]?.id : undefined;
}
