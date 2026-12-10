// The check of a signed release on a fresh machine, before it is published: the release's own
// install script for this system installs it into a new root, and, with a previous signed release,
// installs that one first and upgrades it to this one. Then the installed product verifies the
// archive itself with `ttasks update --from`, its signature and hashes against the keys the
// product carries. A release must pass (and is current already). A rehearsal must be refused:
// no product trusts its key, so nothing a rehearsal made can pass for a release.
//
// An install without --sample makes no sample space. A release's install refuses --sample. A
// rehearsal's install with it makes the space "Sample", which the installed product opens and
// reads. A rehearsal that upgrades installs the previous build with the sample too, reads it with
// that build, upgrades, and reads it with the new one: what a person reads must not change, but
// for a status a step of the new build renames (sample-check.ts). Where the service does not run
// as this account, the sample is proven from its files, and the output says what was left out.
//
// Every install goes into <work>, which must not exist. Nothing outside it is written: no PATH,
// profile, start-up entry or registry value, and no other service is started. The one exception is
// the service's runtime folder on Linux, /run/user/<uid>/ttasks-<install ID>/, which it removes
// when it stops.
// safe-exit comes first: this script loads the product's code and ends through process.exit when
// it is cancelled.
import "../../packages/bridge/src/safe-exit.ts";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { RELEASE_PUBLIC_KEYS } from "../../packages/service/src/version/release-keys.ts";
import { TEST_KEY_FILE } from "../build/signing.ts";
import {
  checkInstalled,
  HOME_VAR,
  releaseOfDist,
  restrictToMe,
  runInstaller,
  runProgram,
  stableCommand,
  type Ran,
  type Release,
} from "../install/test/kit.ts";
import {
  differences,
  NO_SERVICE,
  openSample,
  readSample,
  readWhole,
  renamedSince,
  sampleFormat,
  sampleOf,
  sampleOnDisk,
  sampleOpenHere,
  serviceRuns,
  withService,
} from "./sample-check.ts";

export interface InstallCheck {
  /** The signed release folder: a rehearsal's or the release's. */
  readonly dist: string;
  /** A previous signed release folder to install first and upgrade from. */
  readonly from?: string;
  /** A new folder for the installs. */
  readonly work: string;
  readonly log?: (line: string) => void;
}

const shown = (ran: Ran): string => `\n  exit ${String(ran.status)}\n${ran.stdout}\n${ran.stderr}`;

/** A signed folder as the kit reads it: a rehearsal's by its marker, else the release's. */
function signedRelease(dist: string, work: string): { release: Release; rehearsal: boolean } {
  const rehearsal = existsSync(join(dist, TEST_KEY_FILE));
  return {
    release: releaseOfDist(dist, work, rehearsal ? undefined : RELEASE_PUBLIC_KEYS),
    rehearsal,
  };
}

/** The installed product's own check of the archive: `ttasks update --from <archive> --yes`. */
function productVerifies(root: string, release: Release, rehearsal: boolean): string {
  const ran = runProgram(stableCommand(root), [
    "update",
    "--from",
    join(release.dist, release.archive),
    "--yes",
  ]);
  if (rehearsal) {
    if (
      ran.status !== 5 ||
      !/trusts no release key yet|does not verify with this install's release keys/.test(ran.stderr)
    ) {
      throw new Error(`the installed rehearsal accepted its own archive as a release${shown(ran)}`);
    }
    return "the installed product refuses the rehearsal's archive: no product trusts its key";
  }
  if (ran.status !== 0 || !/is installed and current already/.test(ran.stdout)) {
    throw new Error(`the installed release does not verify its own archive${shown(ran)}`);
  }
  return "the installed product verifies the archive's signature and hashes with its own keys";
}

/** A rehearsal makes the sample when asked and the product reads it; a release refuses to. */
async function sampleChecked(release: Release, rehearsal: boolean, fresh: string, work: string) {
  if (!rehearsal) {
    const refused = join(work, "refused");
    const ran = runInstaller(release, {
      env: { [HOME_VAR]: refused },
      within: work,
      sample: true,
    });
    if (ran.status === 0 || !/makes no sample space/.test(ran.stderr)) {
      throw new Error(`the release's install does not refuse --sample${shown(ran)}`);
    }
    if (existsSync(refused)) {
      throw new Error("the release's install made its root before it refused");
    }
    return "the release's install refuses --sample before it changes anything";
  }
  const env = { [HOME_VAR]: fresh };
  checkInstalled(fresh, release, runInstaller(release, { env, within: work, sample: true }));
  sampleOnDisk(fresh);
  const made = "the install with --sample makes the sample, complete and this machine's";
  if (!serviceRuns()) return `${made}; ${NO_SERVICE}`;
  await withService(fresh, release.version, async () => {
    await openSample(fresh, release);
    readWhole(readSample(fresh));
  });
  return `${made}, and the installed product opens it and reads it`;
}

/**
 * The upgrade of a rehearsal's previous build, which made the sample, to this build: the sample
 * reads the same before and after. The previous build's service reads it and stops; the install
 * script upgrades; the new build's service, which must serve the sample for writing, reads it again.
 */
async function upgradeKeepsSample(
  upgraded: string,
  previous: Release,
  release: Release,
  work: string,
  log: (line: string) => void,
): Promise<void> {
  const env = { [HOME_VAR]: upgraded };
  // The previous build makes the sample; the upgrade only takes it over.
  const install = (build: Release) => {
    checkInstalled(
      upgraded,
      build,
      runInstaller(build, { env, within: work, sample: build === previous }),
    );
  };
  install(previous);
  sampleOnDisk(upgraded);
  log(`installed the previous ${previous.version} with its sample into ${upgraded}`);
  if (!serviceRuns()) {
    install(release);
    sampleOnDisk(upgraded);
    log(
      `upgraded to ${release.version}, and the sample is still there; ${NO_SERVICE}, and comparing it across the upgrade too`,
    );
    return;
  }
  const before = await withService(upgraded, previous.version, async () => {
    await openSample(upgraded, previous);
    return readSample(upgraded);
  });
  readWhole(before);
  const format = sampleFormat(upgraded);
  install(release);
  const after = await withService(upgraded, release.version, async () => {
    await sampleOpenHere(upgraded);
    return readSample(upgraded);
  });
  const differ = differences(renamedSince(before, format), after);
  if (differ.length > 0) {
    throw new Error(`the sample reads differently after the upgrade:\n  ${differ.join("\n  ")}`);
  }
  log(
    `upgraded to ${release.version}: the sample is open for writing and reads the same: ${Object.keys(before).join(", ")}`,
  );
}

export async function installCheck(options: InstallCheck): Promise<void> {
  const log = options.log ?? (() => undefined);
  const work = resolve(options.work);
  if (existsSync(work)) throw new Error(`${work} exists: the check makes its work folder itself.`);
  mkdirSync(work, { recursive: true, mode: 0o700 });
  restrictToMe(work);
  const { release, rehearsal } = signedRelease(resolve(options.dist), join(work, "scripts"));
  log(
    `${rehearsal ? "rehearsal" : "release"} ${release.version} (${release.build}): ${release.archive}`,
  );

  const fresh = join(work, "fresh");
  checkInstalled(
    fresh,
    release,
    runInstaller(release, { env: { [HOME_VAR]: fresh }, within: work }),
  );
  log(`installed fresh into ${fresh}`);
  if (existsSync(sampleOf(fresh))) throw new Error("the install without --sample made a sample");
  log(productVerifies(fresh, release, rehearsal));
  log(await sampleChecked(release, rehearsal, fresh, work));

  if (options.from === undefined) return;
  const previous = signedRelease(resolve(options.from), join(work, "previous-scripts")).release;
  if (previous.version === release.version) {
    throw new Error(`the previous release is ${previous.version} too: nothing to upgrade`);
  }
  const upgraded = join(work, "upgraded");
  if (rehearsal) {
    await upgradeKeepsSample(upgraded, previous, release, work, log);
  } else {
    const env = { [HOME_VAR]: upgraded };
    checkInstalled(upgraded, previous, runInstaller(previous, { env, within: work }));
    log(`installed the previous ${previous.version} into ${upgraded}`);
    checkInstalled(upgraded, release, runInstaller(release, { env, within: work }));
  }
  if (!existsSync(join(upgraded, "versions", previous.version, "manifest.json"))) {
    throw new Error("the upgrade removed the previous version's folder");
  }
  log(`upgraded ${previous.version} to ${release.version} with the release's install script`);
  log(productVerifies(upgraded, release, rehearsal));
}
