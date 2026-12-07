// The check of a signed release on a fresh machine, before it is published: the release's own
// install script for this system installs it into a new root, and, with a previous signed release,
// installs that one first and upgrades it to this one. Then the installed product verifies the
// archive itself with `ttasks update --from`, its signature and hashes against the keys the
// product carries. A release must pass (and is current already). A rehearsal must be refused:
// no product trusts its key, so nothing a rehearsal made can pass for a release.
//
// An install without --sample makes no sample space. A release's install refuses --sample. A
// rehearsal's install with it makes the space "Sample", which the installed product opens and
// reads a task from: through a service of that install's own, which the check starts with `serve`
// (never through the OS) and stops again, because only a service opens a space. It asks that
// service to open the sample as a person at a terminal does, then reads with the command.
//
// Every install goes into <work>, which must not exist. Nothing outside it is written: no PATH,
// profile, start-up entry or registry value, and no other service is started.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { openRpc, parseKey } from "../../packages/bridge/src/protocol/index.ts";
import { KEY_FILE } from "../../packages/service/src/hub/key.ts";
import { canonicalStatePath, installId } from "../../packages/service/src/hub/paths.ts";
import {
  probeService,
  processAlive,
  readServiceRecord,
  shutdownService,
} from "../../packages/service/src/install/context.ts";
import { RELEASE_PUBLIC_KEYS } from "../../packages/service/src/version/release-keys.ts";
import { testEnv } from "../../packages/testkit/src/env.ts";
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

/** The sample space's folder in an install's data. */
const sampleOf = (root: string): string => join(root, "spaces", "sample");

/**
 * Opens the sample with the installed product and reads its first task, through a service of the
 * install's own that this starts and stops again.
 */
async function sampleReads(root: string, release: Release): Promise<void> {
  const stable = stableCommand(root);
  const state = join(root, "state");
  const id = installId(canonicalStatePath(realpathSync.native(state), process.platform));
  const env = testEnv();
  const service = spawn(stable, ["serve"], {
    env,
    stdio: "ignore",
    windowsHide: true,
    // The stable launcher gives the service a hidden console of its own.
    detached: true,
  });
  const exited = new Promise<number | null>((done) => service.once("exit", done));
  try {
    const end = Date.now() + 90_000;
    for (;;) {
      const probe = await probeService(state, id, env, 5_000);
      if (probe.answers && probe.status.state === "ready") break;
      const code = await Promise.race([exited, pause(200).then(() => "running" as const)]);
      if (code !== "running") throw new Error(`the installed service exited ${String(code)}`);
      if (Date.now() > end) throw new Error("the installed service did not become ready");
    }
    // `space open` is the person's own, at a terminal, which this check has none of.
    const endpoint = readServiceRecord(state)?.endpoint;
    if (endpoint === undefined) throw new Error("the installed service names no endpoint");
    const session = await openRpc({
      path: endpoint,
      key: parseKey(readFileSync(join(state, KEY_FILE), "utf8")),
      client: {
        kind: "cli",
        version: release.version,
        build: release.build,
        pid: process.pid,
        package: null,
        tty: { stdin: true, stdout: true },
      },
      context: { env: {} },
    });
    try {
      await session.call("space/open", { path: sampleOf(root) });
    } finally {
      session.close();
    }
    const read = runProgram(stable, ["show", "S-1", "--space", "Sample", "--json"]);
    if (read.status !== 0 || !read.stdout.includes('"title"')) {
      throw new Error(`the installed product reads no task from the sample${shown(read)}`);
    }
  } finally {
    const pid = readServiceRecord(state)?.pid;
    await shutdownService(state, id, env, 10_000);
    const end = Date.now() + 20_000;
    while (pid !== undefined && processAlive(pid) && Date.now() < end) await pause(100);
    if (pid !== undefined && processAlive(pid)) process.kill(pid, "SIGKILL");
    if (service.exitCode === null && service.signalCode === null) service.kill("SIGKILL");
  }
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
    if (existsSync(sampleOf(refused))) throw new Error("the release's install made a sample");
    return "the release's install refuses --sample";
  }
  const env = { [HOME_VAR]: fresh };
  checkInstalled(fresh, release, runInstaller(release, { env, within: work, sample: true }));
  const manifest = JSON.parse(readFileSync(join(sampleOf(fresh), "space.json"), "utf8")) as {
    name?: unknown;
  };
  if (manifest.name !== "Sample") throw new Error("the install with --sample made no sample");
  await sampleReads(fresh, release);
  return "the install with --sample makes the sample, which the installed product opens and reads";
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
  const env = { [HOME_VAR]: upgraded };
  checkInstalled(upgraded, previous, runInstaller(previous, { env, within: work }));
  log(`installed the previous ${previous.version} into ${upgraded}`);
  checkInstalled(upgraded, release, runInstaller(release, { env, within: work }));
  if (!existsSync(join(upgraded, "versions", previous.version, "manifest.json"))) {
    throw new Error("the upgrade removed the previous version's folder");
  }
  log(`upgraded ${previous.version} to ${release.version} with the release's install script`);
  log(productVerifies(upgraded, release, rehearsal));
}
