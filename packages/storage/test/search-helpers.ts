// A stand-in for a claim's change of the space's authority, played directly on a fixture space's
// database for the search tests (A3 3.9.5): a cursor issued before it is refused after. Tests
// only; fixture text only.
import type { Connection } from "../src/driver.ts";
import { newId } from "../src/ids.ts";
import { decodeSpaceRow } from "../src/rows.ts";

/**
 * A new authority incarnation, in the next epoch or in the same one (two claims of one backup can
 * reach the same epoch, A1 3.5), with its lineage entry, as a claim writes them (A1 3.18).
 */
export function changeAuthority(conn: Connection, what: "epoch" | "incarnation"): void {
  const space = decodeSpaceRow(conn.prepare("SELECT * FROM space WHERE one = 1").get());
  const incarnation = newId("ai");
  const epoch = space.authority.epoch + (what === "epoch" ? 1 : 0);
  const entry = {
    incarnation,
    epoch,
    kind: "claim",
    parent: { incarnation: space.authority.incarnation, through_seq: space.lastSeq },
    machine_id: space.authority.machineId,
    at: 1,
  };
  const lineage = { ...space.lineage, incarnations: [...space.lineage.incarnations, entry] };
  conn
    .prepare(
      "UPDATE space SET authority_epoch = $epoch, authority_incarnation = $incarnation, " +
        "lineage = $lineage WHERE one = 1",
    )
    .run({ epoch, incarnation, lineage: JSON.stringify(lineage) });
}
