// The folders a claim brings along. A folder is stored per machine, as that machine spells it, and
// a claim gives the space a new owner that has none: so the projects and tasks keep their folders,
// each folder the former owner had becomes this machine's, where it is a folder here too. The home
// is stored as `~`, so a folder under the former home comes along under this one. The bind's own
// commands, then each folder's marker, as a bind leaves them; the former owner's folders stay as
// they are. A folder that is somewhere else on this computer stays without one.
import type { Id, SpaceWriterHandle } from "@ttasks/storage";
import { folderProblem, formerOwner, WRITE_LIMITS } from "@ttasks/storage";
import type { FolderMarkers } from "../ops/marker.ts";
import { checkFolder, openPath, osOf } from "../ops/folders.ts";
import type { KeptFolders, OpeningSpace } from "./spaces.ts";
import { within } from "./wait.ts";

export interface ClaimedFoldersHost {
  /** This machine. */
  readonly machine: Id<"m">;
  /** The person's home, which a stored `~` stands for; none: nothing comes along. */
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

/** A folder the former owner had, of a project or task with none here. */
interface Candidate {
  readonly owner: string;
  readonly kind: "project" | "task";
  readonly path: string;
}

/** A write of the folders this machine's writer refused: the claim says nothing of them. */
class NotKept extends Error {
  override readonly name = "NotKept";
  readonly code: string;
  constructor(code: string) {
    super("The claimed space's folders could not be written");
    this.code = code;
  }
}

async function candidates(space: OpeningSpace, former: string, here: string): Promise<Candidate[]> {
  const rows = await space.reader.all(SQL.folders, { former, here });
  return rows.map((row) => ({
    owner: String(row["owner"]),
    kind: row["kind"] === "task" ? "task" : "project",
    path: String(row["path"]),
  }));
}

/**
 * Brings the former owner's folders along to this machine (the module header). Each path is
 * looked at once, and all of them within `budgetMs`: a share that does not answer in time is not
 * here, since the claim, committed already, waits for this answer. A write refused throws NotKept.
 */
export async function keepClaimedFolders(
  space: OpeningSpace,
  host: ClaimedFoldersHost,
  budgetMs: number,
): Promise<KeptFolders> {
  const { home } = host;
  // A bind by hand is refused where the home is not known: so is this.
  if (home === undefined) return { kept: 0, notHere: 0 };
  const former = formerOwner(await space.reader.get(SQL.space))?.machine;
  if (former === undefined) return { kept: 0, notHere: 0 };
  const found = await candidates(space, former, host.machine);
  const os = osOf(host.platform);
  const facts = { home, platform: host.platform, reserved: host.reserved() };
  const usable = new Set<string>();
  const looks = [...new Set(found.map((c) => c.path))].map(async (path) => {
    const absolute = openPath(path, home, host.platform);
    // Another system's spelling is not a folder here.
    if (absolute === undefined || folderProblem(path, os) !== undefined) return;
    try {
      if ((await checkFolder({ stored: path, absolute }, facts)) === undefined) usable.add(path);
    } catch {
      // Not a folder this machine can use.
    }
  });
  await within(Promise.all(looks), budgetMs);
  const looked = new Set(usable);
  // A project or task bound here while the folders were looked at keeps its own folder.
  const still = new Set((await candidates(space, former, host.machine)).map((c) => c.owner));
  const live = found.filter((c) => still.has(c.owner));
  const here = live.filter((c) => looked.has(c.path));
  for (let at = 0; at < here.length; at += WRITE_LIMITS.commands) {
    const batch = here.slice(at, at + WRITE_LIMITS.commands);
    await submitFolders(space.writer, host.machine, batch, at / WRITE_LIMITS.commands);
    for (const folder of batch) {
      await host.markers?.mark(
        { space: space.id, kind: folder.kind, id: folder.owner },
        folder.path,
      );
    }
  }
  return { kept: here.length, notHere: live.length - here.length };
}

/** One request of the bind's commands, as the space's own act after the claim. */
async function submitFolders(
  writer: SpaceWriterHandle,
  machine: Id<"m">,
  folders: readonly Candidate[],
  batch: number,
): Promise<void> {
  const result = await writer.submit({
    space_id: writer.spaceId,
    // The claim's incarnation names it, so an open after it writes nothing twice.
    request_id: `claim-folders-${writer.authority.incarnation.slice(3)}-${String(batch)}`,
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
  if (result.status !== "applied") throw new NotKept(result.error?.code ?? result.status);
}
