// pnpm smoke --dist <folder> --work <new folder>: the
// install script on a build that `pnpm build --sign test` made, on this machine:
//   1. this system's test install script, pinned to the build's throwaway key
//      (SHA256SUMS.test-key.pub; the key itself is gone with the build), written into <work>,
//   2. an install into <work>/home through each verifier path (the first is the root
//      the acceptance then takes; the others go beside it), each checked: current, the stable
//      command, install.json and its install ID, `ttasks version` through the stable command,
//   3. the tampered downloads of the Verify line through each verifier path: a look-alike archive
//      whose runnable files are canary stand-ins, SHA256SUMS rewritten, signed again by another
//      key, edited, or its signature missing. Each must stop before anything from it runs, with
//      the canary folder empty and nothing left,
//   4. on Linux and macOS, and on GitHub Actions only (it starts a real TTAM Core), TTAM Core as an
//      install carries it: one more install, whose own service is asked for the Agents page's
//      picture, from what the core read, with a decoy `ttam` and `ttam-core` first on the PATH that
//      leave a mark if anything starts them. The page's own reader decodes a picture; About names
//      the pinned build as the running monitor's; nothing started a decoy. After `ttasks uninstall`
//      at a terminal the core is gone, and the decoys and a TTAM settings file in the home folder
//      are as they were. On Windows the runners are elevated, where the service refuses to run.
//      The core reads the runner's agent apps, of which there are none, and no file of TTasks's
//      holds a provider's,
//   5. the command that runs the installed acceptance next: pnpm accept smoke --installed <work>/home.
// <work> must not exist: it is made user-only (on Windows: this user, SYSTEM and Administrators
// alone, so the roots in it are trusted) and left in place for the acceptance.
// It must lie below folders that no other account can rename (the install script refuses a root
// otherwise): a folder in the home or profile folder, not one in a shared temporary folder.
// Nothing outside <work> is written: no PATH, profile, start-up entry or registry value, beyond
// the service's runtime folder on Linux, removed by its full name.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { AboutView } from "../../packages/contracts/src/about.ts";
import { MONITOR_VARIABLE } from "../../packages/service/src/monitor/find.ts";
import { post } from "../../packages/service/test/http-client.ts";
import { openFeed } from "../../packages/service/test/http-world.ts";
import {
  openSession,
  READY_MS,
  readServiceJson,
  removeRuntimeDir,
  waitFor,
  within,
} from "../../packages/service/test/harness.ts";
import { testEnv } from "../../packages/testkit/src/env.ts";
import { parseAgents } from "../../packages/web/src/store/agents.ts";
import { loadMonitorPin, namesPinnedBuild } from "../build/monitor-core.ts";
import {
  checkInstalled,
  downloadCases,
  fired,
  HOME_VAR,
  installerIn,
  listing,
  prepareCanary,
  releaseOfDist,
  restrictToMe,
  runInstaller,
  runProgram,
  stableCommand,
  unpackRelease,
  VERIFIERS,
  windows,
  type Ran,
  type Release,
} from "./test/kit.ts";

const USAGE = "usage: pnpm smoke --dist <folder of a pnpm build --sign test> --work <new folder>";

function check(ok: boolean, what: string, ran?: Ran): void {
  if (!ok) {
    throw new Error(
      `${what}${ran === undefined ? "" : `\n  exit ${String(ran.status)}\n${ran.stdout}\n${ran.stderr}`}`,
    );
  }
}

/** Step 4: the install's own TTAM Core, asked through its service, and gone with the uninstall. */
async function monitorCase(release: Release, work: string): Promise<void> {
  const root = join(work, "homes", "monitor");
  checkInstalled(root, release, runInstaller(release, { env: { [HOME_VAR]: root }, within: work }));
  const home = join(work, "monitor-home");
  const settings = join(home, ".ttam", "config.toml");
  mkdirSync(join(home, ".ttam"), { recursive: true });
  writeFileSync(settings, "# a TTAM the person installed themselves\n");
  const decoys = join(work, "monitor-decoys");
  const mark = join(work, "monitor-decoy-ran");
  mkdirSync(decoys);
  for (const name of ["ttam", "ttam-core"]) {
    writeFileSync(join(decoys, name), `#!/bin/sh\n: > '${mark}'\nexit 1\n`, { mode: 0o755 });
  }
  // The person's environment, with no monitor named: the test kit's name would stand in for it.
  const env = {
    [MONITOR_VARIABLE]: undefined,
    HOME: home,
    PATH: `${decoys}${delimiter}${process.env["PATH"] ?? ""}`,
  };
  const service = spawn(stableCommand(root), ["serve"], {
    env: testEnv(env),
    stdio: ["pipe", "ignore", "ignore"],
  });
  const exited = new Promise<number | null>((done) => service.once("exit", done));
  let json: ReturnType<typeof readServiceJson>;
  try {
    json = await waitFor(
      () => {
        const read = readServiceJson(root);
        return read?.state === "ready" ? read : undefined;
      },
      READY_MS,
      "the installed service ready",
    );
    const session = await openSession(root, json.endpoint?.path ?? "");
    try {
      const minted = (await session.call("ui/mint_code", {}, { timeoutMs: 20_000 })) as {
        code: string;
        port: number;
      };
      const redeemed = await post(minted.port, "/api/v1/auth/redeem", { code: minted.code });
      const { token } = JSON.parse(redeemed.body) as { token: string };
      const feed = await openFeed(minted.port, token);
      await feed.next((m) => m["type"] === "hello");
      // Visible, not focused: the core answers from what it read, and asks no provider.
      feed.send({ type: "watch", agents: true, visible: true, focused: false });
      let trouble: unknown = "no agents message";
      await feed
        .next((m) => {
          if (m["type"] !== "agents") return false;
          const view = parseAgents(m);
          trouble = view === undefined ? m : view.trouble;
          return view?.picture != null;
        }, 120_000)
        .catch(() => {
          throw new Error(`the Agents page got no picture it can read: ${JSON.stringify(trouble)}`);
        });
      feed.ws.close();
      const about = await post(minted.port, "/api/v1/machine/about", {}, { token });
      const { monitor } = (JSON.parse(about.body) as { result: AboutView }).result;
      const pin = loadMonitorPin();
      check(
        monitor.fits && namesPinnedBuild(monitor.build, pin),
        `About names another monitor than the pinned ${pin.version}: ${JSON.stringify(monitor)}`,
      );
      await session.call("service/shutdown", {}, { timeoutMs: 10_000 }).catch(() => undefined);
    } finally {
      session.close();
    }
    check((await within(exited, 60_000, "the installed service's stop")) === 0, "the stop");
  } finally {
    if (service.exitCode === null) service.kill("SIGKILL");
    removeRuntimeDir(readServiceJson(root));
  }
  check(!existsSync(mark), "a decoy on the PATH was started");
  console.log("smoke: the install's own TTAM Core answered its service, and no decoy ran");

  // Only a person at a terminal uninstalls: `script` gives the command one.
  const uninstall = [stableCommand(root), "uninstall", "--yes"];
  const removed = runProgram(
    "script",
    process.platform === "darwin"
      ? ["-q", "/dev/null", ...uninstall]
      : ["-qec", uninstall.map((word) => `'${word}'`).join(" "), "/dev/null"],
    env,
  );
  check(removed.status === 0, "ttasks uninstall failed", removed);
  check(!existsSync(join(root, "versions")), "the uninstall left the program and its core");
  check(
    existsSync(join(decoys, "ttam")) &&
      readFileSync(settings, "utf8") === "# a TTAM the person installed themselves\n",
    "the uninstall touched the decoys or the TTAM settings",
  );
  console.log("smoke: the uninstall removed the core, and left the decoys and TTAM's settings");
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: { dist: { type: "string" }, work: { type: "string" } },
    strict: true,
  });
  if (values.dist === undefined || values.work === undefined) {
    console.error(USAGE);
    return 2;
  }
  const work = resolve(values.work);
  if (existsSync(work)) {
    console.error(`${work} exists: the smoke makes its work folder itself.`);
    return 2;
  }
  mkdirSync(work, { recursive: true, mode: 0o700 });
  restrictToMe(work);
  const release = releaseOfDist(resolve(values.dist), work);
  console.log(`smoke: ${release.archive}, test key ${release.publicKey.slice(0, 40)}…`);
  mkdirSync(join(work, "homes"));

  for (const [index, verifier] of VERIFIERS.entries()) {
    const root = index === 0 ? join(work, "home") : join(work, "homes", verifier);
    const ran = runInstaller(release, { env: { [HOME_VAR]: root }, verifier, within: work });
    checkInstalled(root, release, ran);
    console.log(`smoke: installed through ${verifier} into ${root}`);
  }

  const versionFolder = unpackRelease(release, join(work, "unpacked", release.version));
  const canary = prepareCanary(join(work, "canary-kit"));
  for (const verifier of VERIFIERS) {
    for (const c of downloadCases(release, versionFolder, join(work, "tamper"), canary, verifier)) {
      const root = join(work, "homes", `tamper-${verifier}-${c.name}`);
      const before = listing(join(work, "homes"));
      const ran = runInstaller(release, {
        root,
        source: c.source,
        installer: installerIn(release, c.source),
        verifier,
        within: work,
      });
      check(
        fired(canary).length === 0,
        `${verifier}, ${c.name}: a file from the download ran`,
        ran,
      );
      check(ran.status !== 0, `${verifier}, ${c.name}: the download was accepted`, ran);
      check(
        /Cannot verify this download/.test(ran.stderr) && c.reason.test(ran.stderr),
        `${verifier}, ${c.name}: refused for another reason`,
        ran,
      );
      check(
        JSON.stringify(listing(join(work, "homes"))) === JSON.stringify(before),
        `${verifier}, ${c.name}: something was left`,
      );
      console.log(`smoke: ${verifier}, ${c.name}: refused before anything ran`);
    }
  }
  if (windows) console.log("smoke: TTAM Core's case is not run: the service refuses this runner");
  else if (process.env["GITHUB_ACTIONS"] !== "true") {
    console.log(
      "smoke: TTAM Core's case is not run: it starts a real TTAM Core, which reads this computer's agent apps, so it runs on GitHub Actions only",
    );
  } else await monitorCase(release, work);

  console.log(`\nsmoke passed. Next: pnpm accept smoke --installed ${join(work, "home")}`);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`smoke FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
