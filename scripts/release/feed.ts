// The check that a release's update feed is the one its own product reads as its version. Apart
// from release.ts, because the product's reader loads dependencies, and the release command loads
// none before its secrets leave the environment.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readFeed } from "../../packages/service/src/version/latest.ts";
import { FEED_FILE } from "../../packages/service/src/version/release.ts";
import { Refusal } from "./release.ts";

/** Refuses a folder whose update feed the product's own reader does not read as `version`. */
export function checkFeed(dist: string, version: string): void {
  const path = join(dist, FEED_FILE);
  const named = existsSync(path) ? readFeed(readFileSync(path, "utf8")) : undefined;
  if (named !== version) {
    throw new Refusal(
      `${FEED_FILE} ${named === undefined ? "is not an update feed the product reads" : `names ${named}`}, where this release is ${version}.`,
    );
  }
}
