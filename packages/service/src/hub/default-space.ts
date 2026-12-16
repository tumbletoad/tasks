// The machine's default space: `[service] default_space` in
// machine.toml. It decides what a new browser tab (`/`), an unbound CLI call and the bridge of an
// agent no task started use. A tab that names its space, a shim and a bound CLI call or bridge never
// look at it.
//
// Only an explicit act of the person changes it: "Make default" in the UI (`POST
// /api/v1/space/default`, the UI's grant is the person) or `ttasks space use <space>` (`space/use`,
// the user's classes only). Both come here. The one other change is the rule of the first own space:
// with several spaces and no default, the person's first own one becomes it, when the service starts
// (service.ts) and when a space is added or the default is forgotten (space-verbs.ts). The edit goes
// through `prepareEdit`/`commitEdit`:
// one key set in `[service]`, every other byte of the file kept, written only if
// the file is still the one checked. The service holds the value it read at start and each value it
// wrote since (reloading the whole file on change is not built).
import { resolve } from "node:path";
import type { JsonObject } from "@ttasks/bridge/protocol";
import { AppError } from "@ttasks/contracts";
import { SHIPPED_FOLDERS } from "@ttasks/brand";
import { isId, type Id } from "@ttasks/storage";
import { commitEdit, prepareEdit, type EditRefusal } from "../config/edit.ts";
import type { ConnectionClass } from "../local/index.ts";
import { isUserClass } from "../ops/index.ts";
import type { Logger } from "./log.ts";

/** A space the service knows, as the default's check reads it. */
interface KnownSpace {
  readonly id?: string | undefined;
  /** The ID its entry in machine.toml names: all there is of a space not open yet. */
  readonly registered?: string | undefined;
  readonly state: string;
}

export interface DefaultSpaceOptions {
  /** The folder of machine.toml. */
  readonly configDir: string;
  readonly log: Logger;
  /** machine.toml's value at start. */
  readonly initial: Id<"sp"> | undefined;
  /** The spaces the service has now: a default must name one of them. */
  readonly known: () => readonly KnownSpace[];
}

/**
 * Who asked: the UI's Make default, `ttasks space use`, or the rule of the first own space. Logged as
 * a word, nothing else.
 */
export type DefaultSource = "ui" | "cli" | "kept";

/**
 * Whether the space in `folder` is the person's own, so that it may become the default by itself: not
 * one that comes with the app, which stands in TTasks's own spaces folder by name.
 */
export const isOwnSpace = (folder: string, spacesFolder: string): boolean =>
  !SHIPPED_FOLDERS.some((name) => resolve(spacesFolder, name) === resolve(folder));

function refused(reason: EditRefusal): AppError {
  switch (reason) {
    case "changed_meanwhile":
      return new AppError({
        code: "conflict",
        message: "machine.toml changed while the default space was being set.",
        hint: "Try again.",
        data: { retryable: true },
      });
    case "invalid_file":
      return new AppError({
        code: "invalid_input",
        message: "machine.toml cannot be read as it is, so nothing was changed.",
        hint: "Run ttasks doctor, then fix machine.toml.",
      });
    case "unsupported_layout":
      return new AppError({
        code: "invalid_input",
        message: "machine.toml writes [service] in a way this command cannot change.",
        hint: "Set default_space in machine.toml by hand.",
      });
    default:
      return new AppError({
        code: "invalid_input",
        message: "The default space cannot be written to machine.toml.",
      });
  }
}

type Verb = (params: JsonObject, cls: ConnectionClass) => Promise<unknown>;

/**
 * `space/use {space}` (`ttasks space use <space>`): the user only. The method table already lets
 * only `cli-interactive` call it; the class is checked again, so another transport refuses agents
 * too. `space` is the space's ID (the CLI resolves a name or a folder through `space/list`).
 */
export function defaultSpaceVerbs(defaults: Pick<DefaultSpace, "make">): Record<string, Verb> {
  return {
    "space/use": (params, cls) => {
      if (!isUserClass(cls)) {
        return Promise.reject(
          new AppError({
            code: "forbidden",
            message: "Only the user can do this.",
            hint: "Ask the user to choose the default space.",
            data: { rule: "user_only" },
          }),
        );
      }
      return defaults.make(params["space"], "cli");
    },
  };
}

export class DefaultSpace {
  readonly #options: DefaultSpaceOptions;
  #current: Id<"sp"> | undefined;
  /** Sets run one at a time, each against the file the one before it wrote. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: DefaultSpaceOptions) {
    this.#options = options;
    this.#current = options.initial;
  }

  /** The default space's ID, or undefined when the machine has none. */
  get(): Id<"sp"> | undefined {
    return this.#current;
  }

  /**
   * Makes `wanted` (a space ID) the machine's default. It must be a space this service has, open or
   * not: a space that is unavailable for a moment stays the person's choice. Resolves with it.
   */
  make(wanted: unknown, source: DefaultSource): Promise<{ default: Id<"sp"> }> {
    if (typeof wanted !== "string" || !isId(wanted, "sp")) {
      return Promise.reject(
        new AppError({
          code: "invalid_input",
          message: "Expected a space ID.",
          data: { issues: [{ path: "space", message: "Expected a space ID" }] },
        }),
      );
    }
    const run = this.#queue.then(
      () => this.#set(wanted, source),
      () => this.#set(wanted, source),
    );
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Unsets the default when it is `id`, a space the person just forgot: a default that names no
   * listed space would refuse every command that names none. Best effort: when machine.toml cannot
   * take it, the value stays for the next start, and this run forgets it. Never throws.
   */
  clear(id: string): Promise<void> {
    const run = this.#queue.then(() => {
      if (this.#current !== id) return;
      this.#current = undefined;
      const prepared = prepareEdit(this.#options.configDir, [
        { op: "unset", table: ["service"], key: "default_space" },
      ]);
      if (prepared.ok) commitEdit(prepared.edit);
    });
    const done = run.catch(() => undefined);
    this.#queue = done;
    return done;
  }

  #set(id: Id<"sp">, source: DefaultSource): { default: Id<"sp"> } {
    const served = (space: KnownSpace) =>
      (space.id ?? space.registered) === id && space.state !== "closed";
    if (!this.#options.known().some(served)) {
      throw new AppError({
        code: "not_found",
        message: "This computer has no space with that ID.",
        hint: "Run ttasks space list.",
      });
    }
    if (this.#current === id) return { default: id };
    const prepared = prepareEdit(this.#options.configDir, [
      { op: "set", table: ["service"], key: "default_space", value: id },
    ]);
    if (!prepared.ok) throw refused(prepared.reason);
    const edited = commitEdit(prepared.edit);
    if (!edited.ok) throw refused(edited.reason);
    this.#current = id;
    this.#options.log.log("config.default_space_set", { source });
    return { default: id };
  }
}
