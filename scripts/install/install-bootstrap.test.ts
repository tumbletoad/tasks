// The one line's bootstraps on the run's test release. Linux (bootstrap.sh): from a local folder
// and through a stand-in `curl` that serves the release folder and records each address it was
// asked for. Windows (bootstrap.ps1): the line a person pastes, `irm <address> | iex`, in the stock
// Windows PowerShell, against the release served over HTTP by this test, which records each
// address. No network either way. Each install goes into a separate TTASKS_HOME below this file's
// own folder, so no account's daily install is touched; the daily install itself runs in CI's
// desktop smokes.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, join } from "node:path";
import { describe as suite, expect, test } from "vitest";
import { PRODUCT_NAME } from "../../packages/brand/src/index.ts";
import { downloadPath, PUBLIC_ORIGIN } from "../../packages/service/src/version/release.ts";
import { testEnv } from "../../packages/testkit/src/env.ts";
import { bootstrapName, installerName, renderBootstrap, TEST_RELEASES_VARIABLE } from "./render.ts";
import { HAS_INSTALLER, HOME_VAR, powershell51, refuseRealAccount, windows } from "./test/kit.ts";
import {
  expectInstalled,
  homes,
  release,
  SLOW,
  useInstallFolder,
  work,
} from "./test/install-file.ts";

/** The installers: install.sh on Linux and macOS, install.ps1 on Windows. */
const describe = suite.runIf(HAS_INSTALLER);

useInstallFolder("bootstrap");

/** The bootstrap of the run's release for this system, in `dir`. */
function bootstrapIn(dir: string): string {
  const kind = windows ? "ps1" : "sh";
  mkdirSync(dir, { recursive: true });
  const file = join(dir, bootstrapName("test", kind));
  writeFileSync(
    file,
    renderBootstrap(release.version, readFileSync(release.installer, "utf8"), "test", kind),
  );
  return file;
}

/**
 * The release folder served over HTTP, any address ending in a file's name; `serve` may answer for
 * a name itself. Every address asked for is kept, in order. A test build of the bootstrap is given
 * only the server's `origin`: the release's path on TTasks's own origin it adds.
 */
async function serveRelease(
  folder: string,
  serve: (name: string) => string | undefined = () => undefined,
): Promise<{ origin: string; asked: string[]; close: () => void }> {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? "";
    asked.push(path);
    const name = basename(path);
    const own = serve(name);
    if (own !== undefined) {
      res.end(own);
      return;
    }
    if (!existsSync(join(folder, name))) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.end(readFileSync(join(folder, name)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    asked,
    close: () => {
      server.close();
    },
  };
}

/** Serves the bootstrap at `file` by its name, beside the release's files. */
const withBootstrap =
  (file: string) =>
  (name: string): string | undefined =>
    name === basename(file) ? readFileSync(file, "utf8") : undefined;

/** The line a person pastes into Windows PowerShell, for `address`; this process keeps serving. */
function paste(
  address: string,
  env: Record<string, string>,
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  refuseRealAccount(work, env[HOME_VAR], env);
  return new Promise((resolve) => {
    const child = spawn(powershell51(), ["-NoProfile", "-Command", `irm ${address} | iex`], {
      cwd: work,
      env: testEnv(env),
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("close", (status) => {
      resolve({ status, stdout, stderr });
    });
  });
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
    "from a folder and through curl by the exact version on TTasks's own address: the installer it pins, then a verified install",
    () => {
      const script = bootstrapIn(join(work, "bootstrap"));
      const local = join(homes, "bootstrap-local");
      const fromFolder = run(script, ["--source", release.dist], { [HOME_VAR]: local });
      expectInstalled(local, fromFolder);
      // What takes a while is said before it starts: the download, then the checks and the install.
      expect(fromFolder.stderr).not.toContain("Downloading");
      expect(fromFolder.stderr).toContain(`Installing ${PRODUCT_NAME} ${release.version} \u2026\n`);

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
      expect(ran.stderr).toContain(`Downloading ${PRODUCT_NAME} ${release.version} \u2026\n`);
      expect(ran.stderr.indexOf("Downloading")).toBeLessThan(ran.stderr.indexOf("Installing"));
      const base = `${PUBLIC_ORIGIN}${downloadPath(release.version, "")}`;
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
      spawnSync("/bin/sh", ["-s", "--", "--source", release.dist], {
        cwd: work,
        env: testEnv(env),
        encoding: "utf8",
        input: `${lines.slice(0, keep).join("\n")}\n`,
        timeout: 600_000,
      });
      expect(existsSync(root), `cut after ${String(keep)} lines`).toBe(false);
    }
  });

  test.runIf(windows)(
    "the pasted line, over HTTP by the exact tag: the installer it pins, then a verified install",
    async () => {
      const bootstrap = bootstrapIn(join(work, "bootstrap-line"));
      const served = await serveRelease(release.dist, withBootstrap(bootstrap));
      try {
        const root = join(homes, "bootstrap-line");
        const ran = await paste(`${served.origin}/${basename(bootstrap)}`, {
          [HOME_VAR]: root,
          [TEST_RELEASES_VARIABLE]: served.origin,
        });
        expectInstalled(root, ran);
        // What takes a while is said before it starts: the download, then the checks and the install.
        expect(ran.stderr).toContain(`Downloading ${PRODUCT_NAME} ${release.version} ...`);
        expect(ran.stderr).toContain(`Installing ${PRODUCT_NAME} ${release.version} ...`);
        // The bootstrap asks TTasks's own path by the exact version it was rendered with.
        const tag = downloadPath(release.version, "");
        expect(served.asked.slice(1)).toEqual([
          `${tag}${installerName("ps1", release.version, "test")}`,
          `${tag}${release.archive}`,
          `${tag}SHA256SUMS`,
          `${tag}SHA256SUMS.sig`,
          `${tag}SHA256SUMS.sshsig`,
        ]);
      } finally {
        served.close();
      }
    },
    SLOW,
  );

  test.runIf(windows)(
    "an installer that is not the one it pins, or a file it cannot download, installs nothing",
    async () => {
      const installer = installerName("ps1", release.version, "test");
      const root = join(homes, "bootstrap-line-refused");
      const bootstrap = bootstrapIn(join(work, "bootstrap-line-refuse"));
      const changed = await serveRelease(release.dist, (name) =>
        name === installer
          ? `${readFileSync(join(release.dist, installer), "utf8")}\n# changed\n`
          : withBootstrap(bootstrap)(name),
      );
      try {
        const refused = await paste(`${changed.origin}/${basename(bootstrap)}`, {
          [HOME_VAR]: root,
          [TEST_RELEASES_VARIABLE]: changed.origin,
        });
        expect(refused.status).not.toBe(0);
        expect(refused.stderr).toContain(installer);
        expect(existsSync(root)).toBe(false);
      } finally {
        changed.close();
      }
      const missing = await serveRelease(join(work, "no-such-release"));
      try {
        const bootstrap = bootstrapIn(join(work, "bootstrap-line-missing"));
        const served = await serveRelease(release.dist, withBootstrap(bootstrap));
        try {
          const short = await paste(`${served.origin}/${basename(bootstrap)}`, {
            [HOME_VAR]: root,
            [TEST_RELEASES_VARIABLE]: missing.origin,
          });
          expect(short.status).not.toBe(0);
          expect(short.stderr).toContain(installerName("ps1", release.version, "test"));
          expect(existsSync(root)).toBe(false);
        } finally {
          served.close();
        }
      } finally {
        missing.close();
      }
    },
    SLOW,
  );

  test.runIf(windows)(
    "a pasted line cut off anywhere before its last line runs nothing",
    async () => {
      const text = readFileSync(bootstrapIn(join(work, "bootstrap-line-cut")), "utf8");
      const lines = text.split("\n");
      const last = lines.findLastIndex((line) => line.trim() !== "");
      for (const keep of [10, Math.floor(last / 3), Math.floor((2 * last) / 3), last]) {
        const cut = await serveRelease(release.dist, (name) =>
          name === "cut.ps1" ? `${lines.slice(0, keep).join("\n")}\n` : undefined,
        );
        const root = join(homes, `bootstrap-line-cut-${String(keep)}`);
        try {
          await paste(`${cut.origin}/cut.ps1`, {
            [HOME_VAR]: root,
            [TEST_RELEASES_VARIABLE]: cut.origin,
          });
          expect(cut.asked, `cut after ${String(keep)} lines`).toHaveLength(1);
          expect(existsSync(root), `cut after ${String(keep)} lines`).toBe(false);
        } finally {
          cut.close();
        }
      }
    },
  );
});
