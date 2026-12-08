// The service's look at a tree space's agent routines, in each round of its runs: every routine
// that is on is asked to claim its time, as the person who switched it on. The writer decides by
// its own clock whether the time has passed, which slot it takes after an absence, and whether a run
// that could not start is due again, so this look assumes no time of its own. A claim that queued
// a run leaves it to the round that follows, which starts it as any queued run.
import { DEFAULT_RUN_PERMISSION, RUN_LIMITS, type RunLimits } from "@ttasks/contracts/runs";
import { claimRequestId, formatTaskRef, type Row } from "@ttasks/storage";
import type { ServedSpace } from "../ops/index.ts";
import { runBriefHash, type RunAgents } from "./agent.ts";
import { runAdapter, runsWith } from "./drivers.ts";

const SQL = {
  prefix: "SELECT ref_prefix FROM space WHERE one = 1",
  /** The agents' routines that are on, with the runs queued for their open time so far. */
  routines:
    "SELECT n.id, n.title, t.ref, r.instance, r.due_at, r.enabled_by, (SELECT count(*) FROM main.runs u " +
    "WHERE u.node_id = n.id AND json_extract(u.spec, '$.due_at') = r.due_at) AS attempts " +
    "FROM nodes n JOIN main.tasks t ON t.id = n.id JOIN routines r ON r.id = n.id " +
    "WHERE n.kind = 'routine' AND n.deleted_at IS NULL AND t.lifecycle = 'active' " +
    "AND r.instance IS NOT NULL AND r.paused = 0 AND r.enabled_by IS NOT NULL",
} as const;

/** What a look needs of the run service. */
export interface RoutineLook {
  readonly agents: RunAgents;
  /** This machine (`m_` ID): the claims are its, and so are the runs they queue. */
  readonly machine: string;
  /** The time limits machine.toml's `[runs]` sets now: read only for a routine that can be claimed. */
  readonly times: () => Pick<RunLimits, "wallMs" | "idleMs">;
}

/**
 * Claims the open time of each of the space's agent routines that is on. Resolves with whether a
 * claim wrote, so may have queued a run. A routine whose agent instance is not on this machine is not claimed.
 */
export async function claimRoutines(served: ServedSpace, look: RoutineLook): Promise<boolean> {
  const { reader, writer, id: space } = served;
  if (reader === undefined || writer === undefined || space === undefined) return false;
  const [prefixRow, rows] = await reader.transaction("deferred", [
    { sql: SQL.prefix, mode: "get" },
    { sql: SQL.routines, mode: "all" },
  ]);
  const prefix = String((prefixRow as Row | undefined)?.["ref_prefix"]);
  let queued = false;
  let times: Pick<RunLimits, "wallMs" | "idleMs"> | undefined;
  for (const row of rows as Row[]) {
    const instance = look.agents
      .instances()
      .find((i) => i.id === row["instance"] && runsWith(i) && i.exec !== undefined);
    if (instance === undefined) continue;
    times ??= look.times();
    const id = String(row["id"]);
    const ref = formatTaskRef(prefix, Number(row["ref"]));
    const result = await writer.submit({
      space_id: space,
      request_id: claimRequestId(id, Number(row["due_at"]), Number(row["attempts"]) + 1),
      actor: {
        scope_id: `routines:${look.machine}`,
        principal_id: String(row["enabled_by"]),
        actor_kind: "human",
        machine_id: look.machine,
        origin: "system",
      },
      command: "routine.claim",
      input: {
        routine: id,
        run: {
          adapter: runAdapter(instance),
          folder: null,
          brief_hash: runBriefHash(ref, String(row["title"]), true, true),
          permission: DEFAULT_RUN_PERMISSION,
          limits: {
            max_turns: RUN_LIMITS.routine.maxTurns,
            ...(times.wallMs === undefined ? {} : { wall_ms: times.wallMs }),
            ...(times.idleMs === undefined ? {} : { idle_ms: times.idleMs }),
          },
        },
      },
    });
    // A claim that wrote anything may have queued a run; one that found nothing to do writes nothing.
    if (result.status === "applied") queued = true;
  }
  return queued;
}
