// Who an agent's connection is: a session of a launch or a run TTasks started, or none. One rule
// for a bridge's bind and for every shell call, decided only from values TTasks issued for the
// start (the ticket, Claude Code's preset session ID) and the home the click recorded, never from
// what a connection says about itself: not its folder, `TTASKS_TASK`, `TTASKS_SPACE`, an agent's
// own thread ID or a tool argument. None is the connection's own identity, exactly as if it
// presented nothing.
//
// A T3 Code thread carries no ticket: T3 gives its agents `T3CODE_THREAD_ID`, the thread the
// click made. A bridge presenting it is the session of that thread's confirmed launch on this
// machine (looked up before the rule runs, `Presented.thread`), with the instance it presents.
//
// - A bridge of a terminal launch must also present the app the click recorded and the instance
//   its home expects: a live row's, any row's when all were revoked (every call is then refused),
//   or `manual` for a home that never had a row. So another app's bridge inside the agent is
//   none, and setup run after Open works.
// - A shell sends its environment only: the value alone decides.
// - A run's bridge presents the run's instance; no app is asked.
// What a session may do is decided again at every call (`standing`), never who it is: its own
// space, which the click or the run's start recorded, and nothing else.
import { INSTANCE_ID, MANUAL_INSTANCE } from "@ttasks/launch";
import type { Named, Live } from "../hub/named.ts";
import type { HomeRows } from "../hub/home-rows.ts";
import type {
  BoundBy,
  Decision,
  Presented,
  Session,
  Standing,
  ThreadLaunch,
} from "../ops/index.ts";
import { anchorOf } from "../ops/binding.ts";

/** What the rule reads, each a port so the bind, a shell call and the model test share it. */
export interface DecideSources {
  /** The live launch or run the values name (hub/named.ts), from the records in memory. */
  named(values: { readonly ticket?: string; readonly preset?: string }): Named;
  /** The rows of a home (hub/home-rows.ts), revoked ones included, newest first. */
  rows(app: string, home: string): HomeRows;
  /** Whether a run of `instance` may use `space` now: while it runs, its own space only. */
  runAllows(instance: string, space: string, run: string): boolean;
  /** Whether `instance`'s home is turned on: one live row names it, or it is the hand-made entry. */
  instanceOn(instance: string): boolean;
}

const TICKET = "TTASKS_TICKET";
const PRESET = "CLAUDE_CODE_SESSION_ID";

/** A launch without an app or a task, or a run without a task, names nothing. */
function sessionOf(live: Live): Session | undefined {
  if (live.task === null) return undefined;
  const copy = live.copy === undefined ? {} : { copy: live.copy };
  if (live.of === "run") {
    return {
      session: live.session,
      space: live.space,
      anchor: anchorOf(live.task),
      home: { of: "run", run: live.run, instance: live.instance },
      ...copy,
    };
  }
  if (live.app === undefined) return undefined;
  return {
    session: live.session,
    space: live.space,
    anchor: anchorOf(live.task),
    home: { of: "launch", launch: live.launch, app: live.app, home: live.home },
    ...copy,
  };
}

/** The one session the values name: two live values of different sessions name none. */
function namedSession(named: Named): { session: Session; by: BoundBy } | undefined {
  if (named.kind === "none") return undefined;
  if (named.kind === "one") {
    const session = sessionOf(named.live);
    return session === undefined ? undefined : { session, by: named.by };
  }
  const ticket = sessionOf(named.ticket);
  const preset = sessionOf(named.preset);
  if (ticket !== undefined && preset !== undefined) return undefined;
  if (ticket !== undefined) return { session: ticket, by: "ticket" };
  return preset === undefined ? undefined : { session: preset, by: "preset" };
}

/** The rows of the home the click recorded; a click that recorded no folder has none. */
const rowsOf = (sources: DecideSources, home: { app: string; home: string | undefined }) =>
  home.home === undefined
    ? ({ kind: "rows", rows: [] } as const)
    : sources.rows(home.app, home.home);

/** The rule: who the connection that presented `presented` is. */
export function decide(sources: DecideSources, presented: Presented): Decision {
  const ticket = presented.env[TICKET];
  const preset = presented.env[PRESET];
  // A T3 Code thread's bridge, when no ticket or preset names a launch or run of its own.
  const thread = presented.via === "bridge" ? presented.thread : undefined;
  if (ticket === undefined && preset === undefined) {
    return thread === undefined ? { kind: "none" } : threadSession(presented, thread);
  }
  const found = namedSession(
    sources.named({
      ...(ticket === undefined ? {} : { ticket }),
      ...(preset === undefined ? {} : { preset }),
    }),
  );
  if (found === undefined) {
    return thread === undefined
      ? { kind: "none", reason: "values" }
      : threadSession(presented, thread);
  }
  const { session, by } = found;
  if (presented.via === "shell") return { kind: "session", session, by };

  // An omitted `--instance` is the hand-made entry's; a malformed one names no home.
  const instance = presented.instance ?? MANUAL_INSTANCE;
  if (!INSTANCE_ID.test(instance)) return { kind: "none", reason: "home" };
  if (session.home.of === "run") {
    if (instance !== session.home.instance) return { kind: "none", reason: "home" };
    return heldElsewhere(presented, session)
      ? { kind: "none", reason: "space" }
      : { kind: "session", session, by };
  }
  const home = session.home;
  // Values name a launch or a run, never a thread.
  if (home.of !== "launch") return { kind: "none", reason: "values" };
  if (presented.app !== home.app) return { kind: "none", reason: "app" };
  const rows = rowsOf(sources, home);
  if (rows.kind === "failed") return { kind: "failed" };
  const live = rows.rows.filter((row) => row.live);
  const expected =
    rows.rows.length === 0
      ? [MANUAL_INSTANCE]
      : (live.length > 0 ? live : rows.rows).map((row) => row.instance);
  if (!expected.includes(instance)) return { kind: "none", reason: "home" };
  if (heldElsewhere(presented, session)) return { kind: "none", reason: "space" };
  return {
    kind: "session",
    session: { ...session, home: { ...home, instance } },
    by,
  };
}

/** A T3 Code thread's bridge: the session of the thread's launch, as the instance it presents. */
function threadSession(presented: Presented, thread: ThreadLaunch): Decision {
  if (presented.via !== "bridge") return { kind: "none" };
  const instance = presented.instance ?? MANUAL_INSTANCE;
  if (!INSTANCE_ID.test(instance)) return { kind: "none", reason: "home" };
  const session: Session = {
    session: thread.session,
    space: thread.space,
    anchor: anchorOf(thread.task),
    home: { of: "t3", launch: thread.launch, instance },
    ...(thread.copy === undefined ? {} : { copy: thread.copy }),
  };
  if (heldElsewhere(presented, session)) return { kind: "none", reason: "space" };
  return { kind: "session", session, by: "thread" };
}

/**
 * One bridge process works in one space for its life: what it holds from an earlier bind, a space
 * or none, wins over a launch's, where the same task reference can name another task.
 */
const heldElsewhere = (presented: Presented, session: Session): boolean =>
  presented.via === "bridge" && presented.held !== undefined && presented.held !== session.space;

/**
 * What a session may do now: its own space only. A launch's session needs its home turned on: a
 * terminal session the live row of its home, and a bridge the row that names the instance it bound
 * with, so one connection never writes under two actor names. A home that never had a row (a
 * hand-made entry) works as `manual`. A T3 Code thread's session needs the instance its bridge
 * bound with turned on. A run's session may use its space while the run runs.
 */
export function standing(sources: DecideSources, session: Session): Standing {
  const home = session.home;
  if (home.of === "run") {
    return {
      kind: "read",
      instance: home.instance,
      may: (space) => sources.runAllows(home.instance, space, home.run),
    };
  }
  const own = (space: string) => space === session.space;
  if (home.of === "t3") {
    return {
      kind: "read",
      instance: home.instance,
      may: (space) => own(space) && sources.instanceOn(home.instance),
    };
  }
  const rows = rowsOf(sources, home);
  if (rows.kind === "failed") return { kind: "failed" };
  if (rows.rows.length === 0) {
    const instance = home.instance ?? MANUAL_INSTANCE;
    return { kind: "read", instance, may: (space) => instance === MANUAL_INSTANCE && own(space) };
  }
  const live = rows.rows.filter((row) => row.live);
  const bound = home.instance;
  const row = live.find((r) => bound === undefined || r.instance === bound);
  const instance = bound ?? row?.instance ?? rows.rows[0]?.instance ?? MANUAL_INSTANCE;
  return { kind: "read", instance, may: (space) => row !== undefined && own(space) };
}
