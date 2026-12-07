// A space made outside the service, as the install's sample is: the check the service makes of a
// new space's folder first (space-verbs.ts space/create), with this machine's facts.
import { checkFolder, newSpaceRefusal } from "./sync-folders.ts";
import { realSyncHost } from "./sync-host.ts";

/** Why no space is written at `folder`, or undefined when one may be. */
export async function newSpaceFolderProblem(
  folder: string,
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | undefined> {
  return newSpaceRefusal(await checkFolder(folder, realSyncHost({ platform, env })));
}
