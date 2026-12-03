// The folders a claim brings along. A folder is stored per machine, as that machine spells it, and
// a claim gives the space a new owner that has none: so the projects and tasks keep their folders,
// each folder the former owner had becomes this machine's, where it is a folder here too. The home
// is stored as `~`, so a folder under the former home comes along under this one. One request of
// the bind's own commands, then each folder's marker, as a bind leaves them; the former owner's
// folders stay as they are. A folder that is somewhere else on this computer stays without one.
import type { Id, SpaceWriterHandle } from "@ttasks/storage";
import { folderProblem, formerOwner } from "@ttasks/storage";
import type { FolderMarkers } from "../ops/marker.ts";
import { checkFolder, openPath, osOf } from "../ops/folders.ts";
import type { KeptFolders, OpeningSpace } from "./spaces.ts";

export interface ClaimedFoldersHost {
  /** This machine. */
  readonly machine: Id<"m">;
  /** The person's home, which a stored `~` stands for; none: no home folder comes along. */
  readonly home: string | undefined;
  readonly platform: NodeJS.Platform;
  /** TTasks's own data: never a project's folder. */
  readonly reserved: () => readonly string[];
  readonly markers?: FolderMarkers;
}

const SQL = {
  space: "SELECT lineage, authority_incarnation FROM space WHERE one = 1",
  /**
   * The former owner's folders of the live projects and tasks that have none on this machine, not
   * even one cleared here.
   */
  folders:
    "SELECT f.owner_id AS owner, f.path AS path, o.kind AS kind FROM folders f " +
    "JOIN nodes o ON o.id = f.owner_id " +
    "WHERE f.machine_id = $former AND f.is_default = 1 AND f.deleted_at IS NULL " +
    "AND o.deleted_at IS NULL AND o.kind IN ('project', 'task') " +
    "AND NOT EXISTS (SELECT 1 FROM folders h WHERE h.owner_id = f.owner_id AND h.machine_id = $here) " +
    "ORDER BY f.owner_id",
} as const;

/** Brings the former owner's folders along to this machine (the module header). */
export async function keepClaimedFolders(
  space: OpeningSpace,
  host: ClaimedFoldersHost,
): Promise<KeptFolders> {
  const former = formerOwner(await space.reader.get(SQL.space));
  if (former === undefined) return { kept: 0, notHere: 0 };
  const rows = await space.reader.all(SQL.folders, { former, here: host.machine });
  const os = osOf(host.platform);
  const facts = { platform: host.platform, reserved: host.reserved() };
  const here: { owner: string; kind: "project" | "task"; path: string }[] = [];
  for (const row of rows) {
    const path = String(row["path"]);
    const absolute = openPath(path, host.home, host.platform);
    // Another system's spelling, or a home this service does not know, is not a folder here.
    const usable =
      absolute !== undefined &&
      folderProblem(path, os) === undefined &&
      (await checkFolder({ stored: path, absolute }, { ...facts, home: host.home ?? "" })) ===
        undefined;
    if (usable) {
      here.push({
        owner: String(row["owner"]),
        kind: row["kind"] === "task" ? "task" : "project",
        path,
      });
    }
  }
  const notHere = rows.length - here.length;
  if (here.length === 0) return { kept: 0, notHere };
  const { writer } = space;
  const result = await submitFolders(writer, host.machine, here);
  if (result !== "applied") return { kept: 0, notHere: rows.length };
  for (const folder of here) {
    await host.markers?.mark({ space: space.id, kind: folder.kind, id: folder.owner }, folder.path);
  }
  return { kept: here.length, notHere };
}

/** One request of the bind's commands, as the space's own act after the claim. */
async function submitFolders(
  writer: SpaceWriterHandle,
  machine: Id<"m">,
  folders: readonly { owner: string; kind: "project" | "task"; path: string }[],
): Promise<string> {
  const result = await writer.submit({
    space_id: writer.spaceId,
    // One per claim: the claim's incarnation names it, so a second open after it changes nothing.
    request_id: `claim-folders-${writer.authority.incarnation.slice(3)}`,
    actor: {
      scope_id: `claim:${machine}`,
      principal_id: await writer.actor("human", "user"),
      actor_kind: "human",
      machine_id: machine,
      origin: "system",
    },
    commands: folders.map((f) => ({
      command: `${f.kind}.folder_set`,
      input: { node: f.owner, path: f.path },
    })),
  });
  return result.status;
}
