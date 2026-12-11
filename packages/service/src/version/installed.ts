// The install as an update and the service's own check see it: its root and state folder, the
// version current names, and the newest release when it is newer. Apart from the updater
// (update.ts), so the service can ask without loading the updater's way to the service.
import { join } from "node:path";
import { PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { compareAppVersions, isAppVersion } from "@ttasks/storage";
import { LayoutError, resolveLayout, type HostFacts, type Layout } from "../hub/paths.ts";
import { readJournal } from "./journal.ts";
import {
  findLatest,
  GITHUB,
  LatestError,
  type LatestRelease,
  type ReleaseSource,
} from "./latest.ts";
import { RELEASE_PUBLIC_KEYS, UPDATE_KEYS } from "./release-keys.ts";
import { trustedKeys } from "./release.ts";
import {
  currentVersion,
  exists,
  InstallError,
  isInstalled,
  readInstallRecord,
  VERSIONS,
} from "./switch.ts";

export interface Install {
  readonly layout: Layout;
  readonly root: string;
  readonly state: string;
  readonly platform: NodeJS.Platform;
}

/**
 * Whether this install looks for newer releases by itself: one the installer made, from a build
 * whose updater trusts the pinned release keys. A run from source has no install record, and a
 * test install's build trusts a throwaway key: neither could take a release.
 */
export function checksForUpdates(facts: HostFacts, keys: readonly string[] = UPDATE_KEYS): boolean {
  if (keys.join("\n") !== RELEASE_PUBLIC_KEYS.join("\n") || trustedKeys(keys).length === 0) {
    return false;
  }
  try {
    openInstall(facts);
    return true;
  } catch (error) {
    if (error instanceof InstallError) return false;
    throw error;
  }
}

export function openInstall(facts: HostFacts): Install {
  let layout: Layout;
  try {
    layout = resolveLayout(facts);
  } catch (error) {
    if (!(error instanceof LayoutError)) throw error;
    throw new InstallError(`${error.message}.`, 2);
  }
  const record = readInstallRecord(layout.state);
  if (record === undefined || !exists(join(layout.root, VERSIONS))) {
    throw new InstallError(
      `${PRODUCT_NAME} is not installed here by its install script, so there is nothing to update.`,
      3,
    );
  }
  if (record["method"] !== "script") {
    // Another channel's updater owns the install.
    throw new InstallError(
      `This install came through ${String(record["method"])}: update it there, so two updaters never fight.`,
      5,
    );
  }
  return { layout, root: layout.root, state: layout.state, platform: facts.platform };
}

export function currentInstalled(install: Install): string {
  const from = currentVersion(install.root, install.platform);
  if (from === undefined || !isInstalled(install.root, from)) {
    throw new InstallError(
      "current names no installed version: install again with the install script.",
      1,
    );
  }
  return from;
}

/** Whether app version `a` is newer than `b`; a name that is no app version is never newer. */
export const isNewer = (a: string, b: string): boolean =>
  isAppVersion(a) && isAppVersion(b) && compareAppVersions(a, b) > 0;

/**
 * What `ttasks update --check` finds, writing nothing: the installed version, the newest release,
 * the same when it is newer, and whether an update was cut off and waits for its repair.
 */
export async function checkLatest(
  options: { readonly facts: HostFacts },
  source: ReleaseSource = GITHUB,
): Promise<{
  readonly installed: string;
  readonly latest: LatestRelease | undefined;
  readonly newer: LatestRelease | undefined;
  readonly interrupted: boolean;
}> {
  const install = openInstall(options.facts);
  const installed = currentInstalled(install);
  const latest = await askLatest(source);
  return {
    installed,
    latest,
    newer: latest !== undefined && isNewer(latest.version, installed) ? latest : undefined,
    interrupted: readJournal(install.state).kind !== "none",
  };
}

async function askLatest(source: ReleaseSource): Promise<LatestRelease | undefined> {
  try {
    return await findLatest(source);
  } catch (error) {
    if (!(error instanceof LatestError)) throw error;
    throw new InstallError(
      `${error.message} Nothing was changed. With a release's files at hand: ${PRODUCT_ID} update --from <archive>`,
      1,
    );
  }
}
