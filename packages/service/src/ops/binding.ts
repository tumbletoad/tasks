// Who a connection is, as the request path reads it: a session of a launch or a run TTasks started,
// or none, the connection's own identity. A bridge is decided at its bind and keeps its value until
// it closes; a shell is decided at each call (binding/decide.ts). Nothing on the request path
// changes one, so one connection never writes under two names.

/**
 * What lets a session use a space, checked on every call: its launch's home, the instance its T3
 * Code thread's bridge bound with, or its run.
 */
export type SessionHome =
  | {
      readonly of: "launch";
      /** The launch (`la_` ID) the session was opened by: a Continue names the run it goes on with. */
      readonly launch: string;
      /** The agent app and home folder the click recorded. A click may record no folder. */
      readonly app: string;
      readonly home: string | undefined;
      /** A bridge's: the instance it bound with, its actor's for its life. A shell has none. */
      readonly instance?: string;
    }
  | {
      readonly of: "t3";
      /** The confirmed T3 Code launch that made the thread. */
      readonly launch: string;
      /** The instance its bridge bound with, its actor's for its life. */
      readonly instance: string;
    }
  | { readonly of: "run"; readonly run: string; readonly instance: string };

/** The confirmed T3 Code launch of a thread on this machine: what its session is made of. */
export interface ThreadLaunch {
  readonly launch: string;
  readonly space: string;
  /** The node it was opened on: a task, a project or the space. */
  readonly task: string;
  readonly session: string;
  readonly copy?: string;
}

/** A session: named after the launch or run whose value the connection presented. */
export interface Session {
  /** `se_` ID. */
  readonly session: string;
  /** The launch's or run's space (`sp_` ID): the session's calls go there and nowhere else. */
  readonly space: string;
  /**
   * The node it was started on: a task (or routine), a project, or the space. A task is the default
   * of every task call that names none; a project or the space is where its progress is logged.
   */
  readonly anchor: Anchor;
  readonly home: SessionHome;
  /**
   * The copy of its space the launch or run was made in (hub/spaces.ts copyToken): once another
   * copy serves the space, every call is refused. Absent for a launch an earlier build recorded.
   */
  readonly copy?: string;
}

/** What a session was started on, by the kind its ID says: a task's or routine's `t_`, a project's `p_`, the space's `sp_`. */
export interface Anchor {
  readonly kind: "task" | "project" | "space";
  readonly id: string;
}

export const anchorOf = (id: string): Anchor => ({
  kind: id.startsWith("p_") ? "project" : id.startsWith("sp_") ? "space" : "task",
  id,
});

/** The task a session was started on, if it was started on one. */
export const sessionTask = (session: Session | undefined): string | undefined =>
  session?.anchor.kind === "task" ? session.anchor.id : undefined;

/** A bridge's binding, fixed at its bind. A shell that is no session has none. */
export type Binding =
  | { readonly kind: "session"; readonly session: Session }
  /**
   * The bridge's own identity, in the one space its bind settled (the machine's default then), or
   * none for its life. Its refusals say what helps.
   */
  | { readonly kind: "none"; readonly space: string | undefined };

/** What a connection presented: a bridge its entry's words and its environment, a shell its environment. */
export type Presented =
  | {
      readonly via: "bridge";
      /** The entry's `--instance` as sent; null when it named none. */
      readonly instance: string | null;
      /** The entry's `--app` as sent; null when it named none. */
      readonly app: string | null;
      readonly env: Readonly<Record<string, string>>;
      /**
       * What an earlier bind of this bridge process answered: a space, which wins over a
       * launch's, or null for none, which it keeps for its life. Undefined: no bind answered yet.
       */
      readonly held: string | null | undefined;
      /** The confirmed T3 Code launch of the thread its `T3CODE_THREAD_ID` names, found at its bind. */
      readonly thread?: ThreadLaunch;
    }
  | { readonly via: "shell"; readonly env: Readonly<Record<string, string>> };

/**
 * Why a connection that presented a value is none: the values name no one session, its home's
 * instance or its app is not the launch's, or its bridge holds another space than the launch's.
 */
export const UNBOUND_REASONS = ["values", "home", "app", "space"] as const;
export type UnboundReason = (typeof UNBOUND_REASONS)[number];

/** Which value named the session. */
export const BOUND_BY = ["ticket", "preset", "thread"] as const;
export type BoundBy = (typeof BOUND_BY)[number];

/**
 * Who a connection is. `failed`: a bridge's home rows could not be read, which is never an answer:
 * the bind fails so its bridge tries again. A shell reads no rows, so its decision never fails.
 */
export type Decision =
  | { readonly kind: "session"; readonly session: Session; readonly by: BoundBy }
  | { readonly kind: "none"; readonly reason?: UnboundReason }
  | { readonly kind: "failed" };

/**
 * What a session may do now: the instance its actor names, and whether a space is allowed. A
 * shell takes its home's live row's instance at each call. `failed`: the rows could not be read.
 */
export type Standing =
  | { readonly kind: "read"; readonly instance: string; may(space: string): boolean }
  | { readonly kind: "failed" };

/** The sessions as the request path asks for them (binding/port.ts answers). */
export interface SessionPort {
  /** Who a connection is, by the one rule, logged. A shell's call asks it at each call. */
  decide(presented: Presented): Decision;
  /** What a session may do now, read again at every check. */
  standing(session: Session): Standing;
  /**
   * How many live sessions each task of `space` has, of those made in the copy `copy` that serves
   * it: running launches and running runs. A copy shows no other copy's sessions as live.
   */
  live(space: string, copy: string | undefined): ReadonlyMap<string, number>;
}
