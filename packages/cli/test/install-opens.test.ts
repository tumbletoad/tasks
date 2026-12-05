// The end of a first install opens TTasks in its window and says so in `ttasks open`'s line; where
// the window cannot open, it says nothing: the install has finished, and its message says how to
// open it. The window is a recorded stand-in, the service a real one.
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { httpWorld, type HttpWorld } from "@ttasks/service/test/http-world";
import { splitGlobals } from "../src/args.ts";
import { openAfterInstall } from "../src/install.ts";
import type { Io } from "../src/io.ts";
import type { StartWindow } from "../src/window.ts";
import { cliEnv } from "./cli-harness.ts";

const SLOW = { timeout: 180_000 };
const worlds: HttpWorld[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.close();
});

/** A desktop session: a display on Linux, a session that is not SSH's on Windows and macOS. */
const DESKTOP = { DISPLAY: ":99" };
const NO_DESKTOP =
  process.platform === "linux" ? {} : { SSH_CONNECTION: "10.0.0.2 50000 10.0.0.1 22" };
const DESKTOP_VARIABLES = ["DISPLAY", "WAYLAND_DISPLAY", "SSH_CONNECTION", "SSH_CLIENT"];

describe("[A2.3.12.4.install.opens] a first install ends with TTasks open in its window", () => {
  test(
    "it opens and says so; without a desktop, in an agent's shell, with --json or without a window it opens nothing and says nothing",
    SLOW,
    async () => {
      const w = await httpWorld("io");
      worlds.push(w);
      const folder = join(w.root, "version");
      mkdirSync(join(folder, "app"), { recursive: true });
      // The window: its program, or on macOS its app.
      if (process.platform === "darwin") mkdirSync(join(folder, "app", "TTasks.app"));
      else {
        const app = process.platform === "win32" ? "ttasks-app.exe" : "ttasks-app";
        writeFileSync(join(folder, "app", app), "stand-in\n");
      }
      const starts: string[] = [];
      const startWindow: StartWindow = (path) => {
        starts.push(path);
        return Promise.resolve({ kind: "shown" });
      };

      const end = async (
        env: Record<string, string>,
        options: { json?: boolean; versionFolder?: string } = {},
      ) => {
        let stdout = "";
        let stderr = "";
        // Only what the case gives says whether this is a desktop session.
        const given = Object.fromEntries(
          Object.entries(cliEnv(w.home, env)).filter(
            ([name]) => !DESKTOP_VARIABLES.includes(name) || name in env,
          ),
        );
        const io: Io = {
          argv: [],
          env: given,
          cwd: w.home,
          platform: process.platform,
          tty: { stdin: true, stdout: true, stderr: true },
          pid: process.pid,
          stdout: (text) => {
            stdout += text;
          },
          stderr: (text) => {
            stderr += text;
          },
          readStdin: () => Promise.resolve(""),
          readFile: (path) => readFile(path, "utf8"),
        };
        const { globals } = splitGlobals(options.json === true ? ["--json"] : []);
        await openAfterInstall(io, globals, {
          versionFolder: options.versionFolder ?? folder,
          startWindow,
        });
        return { stdout, stderr };
      };

      expect(await end(DESKTOP)).toEqual({ stdout: "Opened TTasks in its window.\n", stderr: "" });
      expect(starts).toHaveLength(1);

      const quiet = { stdout: "", stderr: "" };
      expect(await end(NO_DESKTOP)).toEqual(quiet);
      expect(await end({ ...DESKTOP, CLAUDECODE: "1" })).toEqual(quiet);
      expect(await end(DESKTOP, { json: true })).toEqual(quiet);
      expect(await end(DESKTOP, { versionFolder: join(w.root, "no-window") })).toEqual(quiet);
      expect(starts).toHaveLength(1);
    },
  );
});
