// A bridge's bind: who its connection is (decide.ts), and the one space it works in for its life.
// The space is settled here and nowhere else, so no call ever picks or pins one for a bridge:
// - what its process holds from an earlier bind (the bind frame's `held_space`) wins: a space, or
//   none, which it keeps for its life;
// - else a session's space is its launch's, run's or T3 Code thread's;
// - else the machine's default, else the only space. Both are read by registered ID, so a bind
//   while spaces are still opening settles them.
// A bridge that still has no space has none until its process ends: every call is refused, and
// says what settles it.
//
// The binding is fixed from here until the connection closes. A bind writes nothing.
import type { JsonObject } from "@ttasks/bridge/protocol";
import { isId } from "@ttasks/storage";
import type { Binding, SessionPort, ThreadLaunch } from "../ops/index.ts";

export interface BridgesOptions {
  readonly sessions: SessionPort;
  /**
   * The registered spaces and their states: the space manager's, or before it exists the enabled
   * spaces of the configuration, as opening.
   */
  spaces(): readonly {
    readonly id: string | undefined;
    readonly registered?: string | undefined;
    readonly state: string;
  }[];
  /** machine.toml's `[service] default_space` as it is now. */
  defaultSpace(): string | undefined;
  /**
   * The confirmed T3 Code launch of `thread` on this machine, in the open spaces; `not_yet` while
   * a space that may hold it is still opening.
   */
  thread?(thread: string): Promise<ThreadLaunch | "not_yet" | undefined>;
}

const THREAD = "T3CODE_THREAD_ID";

/** The bind could not be decided now: the bind fails, and the bridge tries again. */
export class BindNotYet extends Error {
  constructor() {
    super("The binding cannot be decided yet");
    this.name = "BindNotYet";
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const word = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

/** What the bridge process holds: a space ID, null for none, undefined when it holds nothing. */
function heldOf(context: JsonObject): string | null | undefined {
  const held = context["held_space"];
  if (held === null) return null;
  return typeof held === "string" && isId(held, "sp") ? held : undefined;
}

/** The bind context's environment: its text values only. */
function envOf(context: JsonObject): Record<string, string> {
  const env = context["env"];
  const out: Record<string, string> = {};
  if (!isObject(env)) return out;
  for (const [name, value] of Object.entries(env)) if (typeof value === "string") out[name] = value;
  return out;
}

export class Bridges {
  readonly #options: BridgesOptions;
  readonly #bound = new WeakMap<object, Binding>();
  readonly #open = new Set<object>();

  constructor(options: BridgesOptions) {
    this.#options = options;
  }

  /**
   * The bind frame of an mcp mode connection: its binding, kept for `attach`, and the bind
   * result's `{space, state}`. Throws `BindNotYet` when it cannot be decided now.
   */
  async bind(connection: { readonly context: JsonObject }): Promise<JsonObject> {
    const context = connection.context;
    const held = heldOf(context);
    const env = envOf(context);
    const thread = await this.#thread(env);
    const decision = this.#options.sessions.decide({
      via: "bridge",
      instance: word(context["instance"]),
      app: word(context["app"]),
      env,
      held,
      ...(thread === undefined ? {} : { thread }),
    });
    if (decision.kind === "failed") throw new BindNotYet();
    const binding: Binding =
      decision.kind === "session"
        ? { kind: "session", session: decision.session }
        : {
            kind: "none",
            space: held === undefined ? this.#settle() : (held ?? undefined),
          };
    this.#bound.set(connection, binding);
    const space = binding.kind === "session" ? binding.session.space : binding.space;
    return { space: space ?? null, state: binding.kind === "session" ? "bound" : "unbound" };
  }

  /** The T3 Code launch of the thread the environment names. */
  async #thread(env: Record<string, string>): Promise<ThreadLaunch | undefined> {
    const id = env[THREAD];
    if (id === undefined) return undefined;
    const found = await this.#options.thread?.(id);
    if (found === "not_yet") throw new BindNotYet();
    return found;
  }

  /** The space of a connection that is none and holds none: the default, else the only space. */
  #settle(): string | undefined {
    const configured = this.#options.defaultSpace();
    if (configured !== undefined) return configured;
    const ids = new Set<string>();
    for (const space of this.#options.spaces()) {
      if (space.state === "closed") continue;
      const id = space.id ?? space.registered;
      if (id !== undefined) ids.add(id);
    }
    return ids.size === 1 ? [...ids][0] : undefined;
  }

  /** The mcp hook: the binding of a connection whose bind was answered, open from now. */
  attach(connection: object): Binding | undefined {
    const binding = this.#bound.get(connection);
    if (binding !== undefined) this.#open.add(connection);
    return binding;
  }

  /** The connection ended. */
  closed(connection: object): void {
    this.#open.delete(connection);
  }

  /** How many bridge connections are open now, and how many are a launch's or a run's session. */
  get open(): { readonly connections: number; readonly launch: number; readonly run: number } {
    const counts = { connections: 0, launch: 0, run: 0 };
    for (const connection of this.#open) {
      counts.connections += 1;
      const binding = this.#bound.get(connection);
      if (binding?.kind === "session") {
        counts[binding.session.home.of === "run" ? "run" : "launch"] += 1;
      }
    }
    return counts;
  }
}
