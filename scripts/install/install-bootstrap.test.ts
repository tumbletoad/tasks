// The one line's bootstrap (bootstrap.sh) on the run's test release, Linux: from a local folder and
// through a stand-in `curl` that serves the release folder and records each address it was asked
// for (no network). Each install goes into a separate TTASKS_HOME below this file's own folder, so
// no account's daily install is touched; the daily install itself runs in CI's desktop smoke.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { RELEASE_REPOSITORY } from "../../packages/brand/src/index.ts";
import { testEnv } from "../../packages/testkit/src/env.ts";
import { bootstrapName, installerName, renderBootstrap } from "./render.ts";
import { HOME_VAR, refuseRealAccount, windows } from "./test/kit.ts";
import {
  expectInstalled,
  homes,
  release,
  SLOW,
  useInstallFolder,
  work,
} from "./test/install-file.ts";

useInstallFolder("bootstrap");

/** The bootstrap of the run's release, in `dir`. */
function bootstrapIn(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, bootstrapName("test"));
  writeFileSync(
    file,
    renderBootstrap(release.version, readFileSync(release.installer, "utf8"), "test"),
  );
  return file;
}

function run(script: string, args: readonly string[], env: Record<string, string>) {
  refuseRealAccount(work, env[HOME_VAR], env);
  const result = spawnSync("/bin/sh", [script, ...args], {
    cwd: work,
    env: testEnv(env),
    encoding: "utf8",
    input: "",
    timeout: 600_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("[A2.install.bootstrap] the one line's bootstrap", () => {
  test.runIf(!windows)(
    "from a folder and through curl by the exact tag: the installer it pins, then a verified install",
    () => {
      const script = bootstrapIn(join(work, "bootstrap"));
      const local = join(homes, "bootstrap-local");
      expectInstalled(local, run(script, ["--source", release.dist], { [HOME_VAR]: local }));

      // A stand-in curl: `-o <file> <address>` copied from the release folder, each address logged.
      const fake = join(work, "fake-curl");
      mkdirSync(fake, { recursive: true });
      const asked = join(work, "asked.txt");
      writeFileSync(
        join(fake, "curl"),
        [
          "#!/bin/sh",
          'out=""; url=""',
          "while [ $# -gt 0 ]; do case $1 in -o) out=$2; shift 2 ;; https://*) url=$1; shift ;; *) shift ;; esac; done",
          `printf '%s\\n' "$url" >> '${asked}'`,
          `cp -- '${release.dist}'/"\${url##*/}" "$out"`,
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
      const downloaded = join(homes, "bootstrap-download");
      const ran = run(script, [], {
        [HOME_VAR]: downloaded,
        PATH: `${fake}:${process.env["PATH"] ?? ""}`,
      });
      expectInstalled(downloaded, ran);
      const base = `https://github.com/${RELEASE_REPOSITORY}/releases/download/v${release.version}/`;
      expect(readFileSync(asked, "utf8").trim().split("\n")).toEqual([
        `${base}${installerName("sh", release.version, "test")}`,
        `${base}${release.archive}`,
        `${base}SHA256SUMS`,
        `${base}SHA256SUMS.sig`,
        `${base}SHA256SUMS.sshsig`,
      ]);
    },
    SLOW,
  );

  test.runIf(!windows)(
    "an installer that is not the one it pins, or a missing file, installs nothing",
    () => {
      const script = bootstrapIn(join(work, "bootstrap-refuse"));
      const changed = join(work, "changed-release");
      cpSync(release.dist, changed, { recursive: true });
      const installer = join(changed, installerName("sh", release.version, "test"));
      writeFileSync(installer, `${readFileSync(installer, "utf8")}\n# changed\n`);
      const root = join(homes, "bootstrap-refused");
      const refused = run(script, ["--source", changed], { [HOME_VAR]: root });
      expect(refused.status).toBe(1);
      expect(refused.stderr).toContain(
        "is not the installer of this release. Nothing was installed.",
      );
      expect(existsSync(root)).toBe(false);

      const missing = join(work, "missing-release");
      cpSync(release.dist, missing, { recursive: true });
      rmSync(join(missing, "SHA256SUMS.sshsig"));
      const short = run(script, ["--source", missing], { [HOME_VAR]: root });
      expect(short.status).toBe(1);
      expect(short.stderr).toContain("SHA256SUMS.sshsig is not in");
      expect(existsSync(root)).toBe(false);
    },
    SLOW,
  );

  test.runIf(!windows)("a download cut off anywhere before its last line runs nothing", () => {
    const text = readFileSync(bootstrapIn(join(work, "bootstrap-cut")), "utf8");
    const lines = text.split("\n");
    const last = lines.findLastIndex((line) => line.trim() !== "");
    for (const keep of [10, Math.floor(last / 3), Math.floor((2 * last) / 3), last]) {
      const root = join(homes, `bootstrap-cut-${String(keep)}`);
      const env = { [HOME_VAR]: root };
      refuseRealAccount(work, root, env);
      // What `curl … | sh` hands sh when the download stops after `keep` lines.
      const result = spawnSync("/bin/sh", ["-s", "--", "--source", release.dist], {
        cwd: work,
        env: testEnv(env),
        encoding: "utf8",
        input: `${lines.slice(0, keep).join("\n")}\n`,
        timeout: 600_000,
      });
      expect(result.stderr, `cut after ${String(keep)} lines`).not.toContain("Self-test");
      expect(existsSync(root), `cut after ${String(keep)} lines`).toBe(false);
    }
  });
});
