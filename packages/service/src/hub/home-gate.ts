// The grant gate's answer from the grants table (ops/grant.ts) for a bridge that is no session:
// it works in the machine's default space (`service.default_space`, else the one space served),
// and an instance only while it has one live agent-home row. Setup keeps one live row per home
// (hub/agent-homes.ts) and one home per instance: a row revoked by `ttasks setup agents --remove`,
// or replaced by another answer, gives nothing from that moment, so the next call of every
// connection of the home sees it. A bridge still holding a default that moved since is refused
// until its app restarts and takes the new one.
//
// The instance is all a connection shows of its home (the bind frame carries no home folder), so
// two homes registered as one instance could not be told apart: revoking one would leave its
// entry working through the other's row. `setup/home_grant` refuses an instance another home's
// live row holds; an instance two live rows hold all the same (registered before that rule) is
// refused here until setup is run again, rather than given the union of both.
//
// The hand-made entry, one without `--instance` (`agent:manual`), has no row. The configured
// default counts whether or not it is served now, so a call on it hears `space_unavailable` (or
// `ambiguous`) from the request path rather than a grant refusal.
import { isLive, type GrantStore } from "../local/index.ts";
import { MANUAL_INSTANCE, type HomeGate } from "../ops/index.ts";

export interface HomeGateHost {
  /** The grants table, as it is now. */
  grants(): Pick<GrantStore, "list">;
  /** The spaces this service serves. */
  spaces(): readonly {
    readonly id: string | undefined;
    readonly registered?: string | undefined;
    readonly state: string;
  }[];
  /** machine.toml's `[service] default_space` as it is now. */
  defaultSpace(): string | undefined;
}

/** The space the hand-made entry may use: the configured default, else the one space served. */
function machineDefault(host: HomeGateHost): string | undefined {
  const configured = host.defaultSpace();
  if (configured !== undefined) return configured;
  // Copies of one space share its ID: they are one space here, a copy not served yet
  // (unavailable) by the ID its entry names.
  const live = new Set(
    host.spaces().flatMap((s) => (s.state === "closed" ? [] : [s.id ?? s.registered])),
  );
  return live.size === 1 ? [...live][0] : undefined;
}

/** The one live row of `instance`: none, or two that a home registered before setup refused it. */
function liveRow(host: Pick<HomeGateHost, "grants">, instance: string) {
  const now = new Date();
  const rows = host
    .grants()
    .list("agent_home")
    .filter((row) => row.attrs["instance"] === instance && isLive(row, now));
  return rows.length === 1 ? rows[0] : undefined;
}

/**
 * Whether `instance`'s home is turned on: one live row names it. The hand-made entry has no row
 * and is always on: a row naming `manual` (setup refuses to make one) gives it nothing, and
 * nothing else of it outlives a revoke.
 */
export const homeOn = (host: Pick<HomeGateHost, "grants">, instance: string): boolean =>
  instance === MANUAL_INSTANCE || liveRow(host, instance) !== undefined;

export function homeGate(host: HomeGateHost): HomeGate {
  const on = (instance: string) => homeOn(host, instance);
  return {
    may: (instance, space) => on(instance) && machineDefault(host) === space,
    spaceOf: (instance) => (on(instance) ? machineDefault(host) : undefined),
    machineDefault: () => machineDefault(host),
  };
}
