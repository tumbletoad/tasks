// The update from a release, with real builds, a real install and real processes, as a person meets
// it after the first tag: the run's older version installed by its install script, the newer one
// served as GitHub serves a release (fixture.ts serveRelease), and both builds pointed at that
// server and trusting the key that signed it (bundle.ts testReleaseEdits, test builds only):
//
//   command   `ttasks update --check` names the newer release, and `ttasks update --yes` downloads,
//             verifies and installs it.
//   service   The service finds it when asked to look, Update hands the update over, and the attempt
//             ends as updated, with the newer version running.
//   trial     With the trial refusing a space the service holds writable (its writer folder is not
//             on record any more), the attempt ends as failed with its reason, and nothing changed.
//
// Nothing here touches a real install, autostart place, PATH or shell profile.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe as suite, expect, test } from "vitest";
import { PRODUCT_NAME } from "../../packages/brand/src/index.ts";
import { readMachine } from "../../packages/service/src/hub/machine.ts";
import { currentVersion } from "../../packages/service/src/version/switch.ts";
import { createSpace } from "../../packages/storage/src/index.ts";
import { checkedDriver } from "../../packages/testkit/src/index.ts";
import { testEnv } from "../../packages/testkit/src/env.ts";
import { TEST_RELEASES_VARIABLE } from "../../scripts/build/bundle.ts";
import { runsElevated, runVersion } from "../../scripts/install/test/kit.ts";
import { serveRelease } from "./fixture.ts";
import { installedForFile, SLOW } from "./installed.ts";

/** The installed service refuses an elevated token (exit 64): skipped where the test is elevated. */
const elevated = runsElevated();
const describe = suite.skipIf(elevated);

let served: Awaited<ReturnType<typeof serveRelease>> | undefined;
let newer = "";
beforeAll(async () => {
  if (elevated) return;
  const second = await runVersion("second");
  newer = second.release.version;
  served = await serveRelease(second.release.dist, newer);
}, SLOW);
afterAll(() => {
  served?.close();
});

/** The server's address, as a test build reads it: `<base>/api/latest` and `<base>/dl`. */
const base = () => served?.source.latest.replace(/\/api\/latest$/, "") ?? "";
const install = installedForFile("latest", {
  skip: elevated,
  env: () => ({ [TEST_RELEASES_VARIABLE]: base() }),
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The installed command, run without blocking this process: the release server it asks lives in
 * this process too.
 */
function run(
  file: string,
  args: readonly string[],
): Promise<{ code: number; out: string; stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { env: testEnv({ [TEST_RELEASES_VARIABLE]: base() }), timeout: 300_000, windowsHide: true },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        resolve({ code, out: `${stdout}${stderr}`, stdout });
      },
    );
  });
}

/** A session of the person's page with the service: `ttasks open --print-url`'s code, redeemed. */
async function pageSession(): Promise<(action: string, body?: object) => Promise<unknown>> {
  const opened = await run(install().stable, ["open", "--print-url", "--json"]);
  if (opened.code !== 0) throw new Error(opened.out);
  const url = new URL((JSON.parse(opened.stdout) as { url: string }).url);
  const code = new URLSearchParams(url.hash.slice(1)).get("k") ?? "";
  const headers = { "Content-Type": "application/json", Origin: url.origin };
  const redeemed = await fetch(`${url.origin}/api/v1/auth/redeem`, {
    method: "POST",
    headers,
    body: JSON.stringify({ code }),
  });
  const { token } = (await redeemed.json()) as { token: string };
  return async (action, body = {}) => {
    const reply = await fetch(`${url.origin}/api/v1/machine/${action}`, {
      method: "POST",
      headers: { ...headers, Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const text = await reply.text();
    if (reply.status !== 200) throw new Error(`${action}: ${String(reply.status)} ${text}`);
    return (JSON.parse(text) as { result: unknown }).result;
  };
}

interface Status {
  readonly eligible: boolean;
  readonly newer: { readonly version: string } | null;
  readonly attempt: {
    readonly state: string;
    readonly to: string;
    readonly message?: string;
  } | null;
}

/**
 * The attempt's end as the service reports it, read through the service's restart. Only a service
 * that answers the read-only probe by itself is asked: `ttasks open` would start a stopped one, and
 * so could stand in for the restart the updater owes, or bring back a service the update stopped.
 */
async function attemptEnds(): Promise<NonNullable<Status["attempt"]>> {
  const w = install();
  const end = Date.now() + 600_000;
  for (;;) {
    try {
      if ((await w.serviceVersion()) === undefined) throw new Error("no service answers yet");
      const status = (await (await pageSession())("updates")) as Status;
      const state = status.attempt?.state;
      if (status.attempt !== null && (state === "updated" || state === "failed")) {
        return status.attempt;
      }
    } catch {
      // The service is stopped or starting during the update.
    }
    if (Date.now() > end) throw new Error("the update did not end");
    await pause(1_000);
  }
}

describe("[A2.3.12.6.update.release] the update from a release, with real builds and processes", () => {
  test(
    "ttasks update --check names the newer release, and ttasks update installs it",
    async () => {
      const w = install();
      const older = w.versions[0];
      expect(currentVersion(w.root, process.platform)).toBe(older);
      const checked = await run(w.stable, ["--json", "update", "--check"]);
      expect(checked.code, checked.out).toBe(0);
      expect(JSON.parse(checked.stdout)).toMatchObject({
        installed: older,
        newer: { version: newer },
      });
      // Only looked: the older build is still the one in place.
      expect(currentVersion(w.root, process.platform)).toBe(older);
      const updated = await run(w.stable, ["update", "--yes"]);
      expect(updated.code, updated.out).toBe(0);
      expect(currentVersion(w.root, process.platform)).toBe(newer);
      expect((await run(w.stable, ["version"])).out).toContain(`${PRODUCT_NAME} ${newer}`);
      await w.stopService();
      // Back to the older version for the next test.
      expect(w.install(older).status).toBe(0);
    },
    SLOW,
  );

  test(
    "the service finds it, Update hands the update over, and the attempt ends as updated",
    async () => {
      const w = install();
      await w.ensureService();
      const call = await pageSession();
      const looked = (await call("updates_check")) as Status;
      expect(looked.eligible).toBe(true);
      expect(looked.newer?.version).toBe(newer);
      const pressed = (await call("update", { wait: false })) as { started: boolean };
      expect(pressed.started).toBe(true);
      expect(await attemptEnds()).toMatchObject({ state: "updated", to: newer });
      expect(currentVersion(w.root, process.platform)).toBe(newer);
      expect(await w.serviceVersion()).toBe(newer);
      await w.stopService();
      expect(w.install(w.versions[0]).status).toBe(0);
    },
    SLOW,
  );

  test(
    "with the trial refusing a space the service holds writable, the attempt ends as failed and nothing changed",
    async () => {
      const w = install();
      const older = w.versions[0];
      // A space this machine writes: made with the machine's own ID, which its service gave it.
      await w.ensureService();
      const machine = readMachine(w.state, process.platform);
      if (machine === undefined) throw new Error("the service made no machine record");
      const spaceDir = join(w.work, "spaces", "trial");
      mkdirSync(join(w.work, "spaces"), { recursive: true });
      const made = createSpace(await checkedDriver(), spaceDir, {
        name: "Trial",
        ownerLabel: "Fixture Owner",
        machineId: machine.id,
      });
      mkdirSync(join(w.root, "config"), { recursive: true });
      writeFileSync(
        join(w.root, "config", "machine.toml"),
        `[[spaces]]\nid = "${made.space.spaceId}"\npath = ${JSON.stringify(spaceDir)}\n`,
      );
      await w.stopService();
      await w.startService();
      // The service opened the space as its writer and noted where; that note is taken away, so
      // the new build's trial cannot find the folder it would write.
      const settings = join(w.state, "spaces", `${made.space.spaceId}.json`);
      const end = Date.now() + 60_000;
      while (!(existsSync(settings) && readFileSync(settings, "utf8").includes("writer_folder"))) {
        if (Date.now() > end) throw new Error("the service did not note the space's folder");
        await pause(200);
      }
      const record = JSON.parse(readFileSync(settings, "utf8")) as Record<string, unknown>;
      delete record["writer_folder"];
      writeFileSync(settings, JSON.stringify(record));
      const call = await pageSession();
      await call("updates_check");
      const pressed = (await call("update", { wait: false })) as { started: boolean };
      expect(pressed.started).toBe(true);
      const ended = await attemptEnds();
      expect(ended).toMatchObject({ state: "failed", to: newer });
      // The new build's own words for this space, not any failure: an updater that never ran says
      // other things.
      expect(ended.message).toContain("Trial");
      expect(ended.message).toContain("This computer has no record of the folder it writes it in");
      expect(currentVersion(w.root, process.platform)).toBe(older);
      expect(await w.serviceVersion()).toBe(older);
      expect(existsSync(join(spaceDir, "space.db"))).toBe(true);
    },
    SLOW,
  );
});
