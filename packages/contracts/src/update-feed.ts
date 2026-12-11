// The update feed, `latest.json`: a file of every release that names its version. An installed
// TTasks reads the newest release's feed to learn whether a newer version is out, and trusts it for
// nothing else: what it then downloads is verified with the installed version's own keys.
import { z } from "zod";

/**
 * `version` is the one field a release may never rename or drop, because every copy that reads the
 * feed is older than it. A copy ignores the fields it does not know.
 */
export const UpdateFeed = z.object({ version: z.string() });
export type UpdateFeed = z.infer<typeof UpdateFeed>;
