// `ttasks doctor --self-test` with the service checks: it works without a
// service, it tells an untrusted endpoint from a stopped service, and with a running service it
// reports its version, protocol and spaces, and recent crash files. Fixture text only.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { RpcError } from "@ttasks/bridge/protocol";
import { endpointRoot, listen } from "@ttasks/bridge/test/endpoint";
import { runKeys, serviceEntry } from "@ttasks/service/install";
import { tempRoot } from "@ttasks/service/test/harness";
import { captureIO, fakeContext, MemoryRegistry } from "@ttasks/service/test/install-fakes";
import { CLI_SPEC } from "../src/args.ts";
import type { Session } from "../src/connect.ts";
import { requestCheck, spacesCheck } from "../src/doctor.ts";
import { runMain, startWorld, type CliWorld } from "./cli-harness.ts";

interface Report {
  ok: boolean;
  checks: { id: string; status: string; detail: string }[];
}

const status = (report: Report, id: string) => report.checks.find((c) => c.id === id)?.status;

let world: CliWorld;
/** Linux: a stand-in systemd-run first on the service's PATH, so the scope probe starts no unit. */
let tools: ReturnType<typeof tempRoot> | undefined;
let probes = "";

beforeAll(async () => {
  let env: Record<string, string> | undefined;
  if (process.platform === "linux") {
    tools = tempRoot("dt");
    probes = join(tools.root, "probes.txt");
    const bin = join(tools.root, "bin");
    mkdirSync(bin, { mode: 0o700 });
    writeFileSync(join(bin, "systemd-run"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${probes}'\n`, {
      mode: 0o700,
    });
    env = { PATH: `${bin}:${process.env["PATH"] ?? "/usr/bin:/bin"}` };
  }
  // A terminal and its fallback set in machine.toml, so the service looks up none of this
  // machine's defaults and the row does not depend on the machine that runs the test.
  const machineToml =
    process.platform === "win32"
      ? '[terminal]\napp = "wt"\npath = \'C:\\fixture\\wt.exe\'\nfallbacks = ["console"]\n'
      : '[terminal]\napp = "kitty"\npath = \'/opt/fixture/kitty\'\nfallbacks = ["konsole"]\n';
  world = await startWorld("dr", { machineToml, ...(env === undefined ? {} : { env }) });
}, 180_000);

afterAll(async () => {
  try {
    await world.close();
  } finally {
    tools?.cleanup();
  }
}, 120_000);

describe("[A2.3.13.cli.doctor] ttasks doctor --self-test", () => {
  test("without a service: a failed service check, and the command still answers", async () => {
    const temp = tempRoot("dn");
    try {
      const ran = await runMain(["doctor", "--self-test", "--json"], {
        home: join(temp.root, "h"),
      });
      expect(ran.code).toBe(1);
      const report = JSON.parse(ran.stdout) as Report;
      expect(report.ok).toBe(false);
      expect(status(report, "service")).toBe("fail");
      expect(status(report, "sessions")).toBe("skip");
      const text = await runMain(["doctor"], { home: join(temp.root, "h") });
      expect(text.stdout).toMatch(/^fail {2}paths:/m);
      // Where the spaces' backups go by default, outside the data folder.
      expect(text.stdout).toContain(join(temp.root, "h-backups"));
      // Each line fits a terminal 80 columns wide; only a word longer than that stands alone.
      const long = text.stdout.split("\n").filter((line) => line.length > 80);
      expect(long.filter((line) => line.trimStart().includes(" "))).toEqual([]);
    } finally {
      temp.cleanup();
    }
  });

  test("the autostart row is service status's answer, and a warning only when it was asked for and will not happen", async () => {
    const temp = tempRoot("da");
    try {
      // Windows's flow on every OS: an in-memory registry, never a real Run value.
      const registry = new MemoryRegistry();
      const fake = fakeContext({ platform: "win32", dir: temp.root, registry });
      const main = { serviceContext: () => fake.ctx };
      const row = async () => {
        const ran = await runMain(["doctor", "--json"], { home: join(temp.root, "h"), main });
        return (JSON.parse(ran.stdout) as Report).checks.find((c) => c.id === "autostart");
      };
      const statusLine = async () => {
        const ran = await runMain(["service", "status"], { home: join(temp.root, "h"), main });
        return /^ {2}Autostart: (.*)$/m.exec(ran.stdout)?.[1];
      };
      // Never set up: what is so, and how to turn it on.
      expect(await row()).toEqual({
        id: "autostart",
        status: "info",
        detail:
          "off: this install has no entry, so Windows does not start the service at sign-in. To have it start by itself: ttasks service install",
      });
      expect(await statusLine()).toBe((await row())?.detail);
      // At a terminal 80 columns wide the row wraps under its label; a pipe keeps it whole, above.
      const narrow = await runMain(["service", "status"], {
        home: join(temp.root, "h"),
        main,
        tty: { stdin: false, stdout: true, stderr: false },
        columns: 80,
        env: { NO_COLOR: "1" },
      });
      expect(narrow.stdout.split("\n").filter((line) => line.length > 80)).toEqual([]);
      expect(narrow.stdout).toContain(
        "  Autostart: off: this install has no entry, so Windows does not start the\n" +
          "             service at sign-in. To have it start by itself:\n" +
          "             ttasks service install\n",
      );
      const io = captureIO();
      expect(await serviceEntry("install", { yes: true }, io.io, () => fake.ctx)).toBe(0);
      expect(await row()).toEqual({
        id: "autostart",
        status: "ok",
        detail: "on: Windows starts the service when you sign in",
      });
      expect(await statusLine()).toBe((await row())?.detail);
      // Switched off in Task Manager: the person's choice, not a warning.
      const approved = runKeys(fake.ctx.roots.registryRoot).approved;
      const off = { name: fake.ctx.names.runValue, kind: "REG_BINARY", data: "03" } as const;
      registry.set(approved, off);
      expect((await row())?.status).toBe("info");
      // The entry is there and its launcher is gone: asked for, and it will not happen.
      rmSync(fake.ctx.program);
      expect(await row()).toMatchObject({ status: "warn" });
      expect((await row())?.detail).toContain("the program the entry starts is gone");
    } finally {
      temp.cleanup();
    }
  });

  test("an endpoint that fails the handshake is untrusted, not stopped", async () => {
    const temp = tempRoot("du");
    const root = endpointRoot();
    const path = root.path("fake");
    // Removed whatever happens, a failed listen included.
    const fake = await listen(path, (socket) => {
      socket.write("not a challenge\n");
    }).catch((error: unknown) => {
      root.remove();
      temp.cleanup();
      throw error;
    });
    try {
      const home = join(temp.root, "h");
      const state = join(home, "state");
      mkdirSync(state, { recursive: true, mode: 0o700 });
      writeFileSync(join(state, "ipc.key"), randomBytes(32).toString("base64url"));
      writeFileSync(
        join(state, "service.json"),
        JSON.stringify({ state: "ready", pid: process.pid, endpoint: { kind: "unix", path } }),
      );
      const ran = await runMain(["doctor", "--self-test", "--json"], { home });
      const report = JSON.parse(ran.stdout) as Report;
      expect(status(report, "endpoint")).toBe("fail");
      expect(report.checks.find((c) => c.id === "endpoint")?.detail).toContain(
        "failed the handshake",
      );
    } finally {
      await fake.close();
      root.remove();
      temp.cleanup();
    }
  });

  test("a running service: version, protocol, spaces and recent crash files", async () => {
    const ok = await runMain(["doctor", "--self-test", "--json"], { home: world.home });
    const report = JSON.parse(ok.stdout) as Report;
    expect(ok.code, ok.stdout).toBe(0);
    expect(status(report, "service")).toBe("ok");
    expect(status(report, "endpoint")).toBe("ok");
    expect(status(report, "spaces")).toBe("ok");
    expect(report.checks.find((c) => c.id === "spaces")?.detail).toContain("Mira: open");
    expect(status(report, "requests")).toBe("ok");
    expect(report.checks.find((c) => c.id === "requests")?.detail).toContain("your space answered");
    // A space the person closed is as they left it: listed, not warned about.
    const person = (argv: string[]) =>
      runMain(argv, { home: world.home, cwd: world.root, tty: true });
    expect(
      (await person(["space", "create", "Shelved", "--path", join("s", "shelved")])).code,
    ).toBe(0);
    expect((await person(["space", "close", "Shelved"])).code).toBe(0);
    const shelved = JSON.parse(
      (await runMain(["doctor", "--self-test", "--json"], { home: world.home })).stdout,
    ) as Report;
    expect(status(shelved, "spaces")).toBe("ok");
    expect(shelved.checks.find((c) => c.id === "spaces")?.detail).toContain("Shelved: closed");
    // The launch rows and the sessions row come from the running service; none fails
    // the report, and a service with no agent connection has nothing shared or dropped.
    for (const id of ["launch.scopes", "launch.terminal", "launch.env", "launch.t3", "sessions"]) {
      expect([id, status(report, id)]).not.toEqual([id, undefined]);
      expect([id, status(report, id)]).not.toEqual([id, "fail"]);
    }
    expect(status(report, "sessions")).toBe("ok");
    expect(status(report, "launch.t3")).toBe("skip");
    // The service's own launch service answers them: its environment's check, and on Linux the
    // scope probe a terminal launch runs (here the stand-in systemd-run, which exits 0).
    const env = report.checks.find((c) => c.id === "launch.env");
    expect(env?.detail).not.toContain("fixed environment");
    if (process.platform === "win32") expect(["ok", "warn"]).toContain(env?.status);
    else expect(env?.detail).toContain("No launch has read your login shell's environment yet");
    if (process.platform === "linux") {
      expect(status(report, "launch.scopes")).toBe("ok");
      expect(readFileSync(probes, "utf8")).toMatch(/^--user --scope .* -- \S+$/m);
    } else expect(status(report, "launch.scopes")).toBe("skip");
    if (process.platform !== "darwin") {
      expect(report.checks.find((c) => c.id === "launch.terminal")).toMatchObject({
        id: "launch.terminal",
        status: "ok",
        detail: `Terminals open in ${process.platform === "win32" ? "Windows Terminal" : "kitty"}: your choice in Settings.`,
      });
    }

    // A service whose status answers while its operations fail does not pass.
    const broken = await runMain(["doctor", "--self-test", "--json"], {
      home: world.home,
      main: {
        wrap: (session) => ({
          bound: session.bound,
          close: () => {
            session.close();
          },
          call: (...args: Parameters<typeof session.call>) =>
            args[0] === "op/call"
              ? Promise.reject(new RpcError(-32603, "Internal error"))
              : session.call(...args),
        }),
      },
    });
    expect(broken.code).toBe(1);
    expect(status(JSON.parse(broken.stdout) as Report, "requests")).toBe("fail");

    // A service that runs another version than this CLI: the row names the command that fixes it.
    const behind = await runMain(["doctor", "--json"], {
      home: world.home,
      main: {
        wrap: (session) => ({
          bound: session.bound,
          close: () => {
            session.close();
          },
          call: async (...args: Parameters<typeof session.call>) => {
            const answer = await session.call(...args);
            return args[0] === "service/status"
              ? { ...(answer as object), version: "0.0.1-older" }
              : answer;
          },
        }),
      },
    });
    const row = (JSON.parse(behind.stdout) as Report).checks.find((c) => c.id === "service");
    expect(row?.status).toBe("warn");
    expect(row?.detail).toContain("Restart the service: ttasks service restart.");

    writeFileSync(
      join(world.home, "state", "crash", "20261112T080000Z-1.json"),
      JSON.stringify({ event: "service.crash" }),
    );
    const crashed = JSON.parse(
      (await runMain(["doctor", "--json"], { home: world.home })).stdout,
    ) as Report;
    expect(status(crashed, "crashes")).toBe("warn");
    expect(crashed.checks.find((c) => c.id === "crashes")?.detail).toContain("service.crash 1");
  }, 120_000);

  test("the request check never passes without asking, and fails when op/call fails", async () => {
    const entries = { entries: CLI_SPEC.verbs.map((verb) => ({ name: verb.entry })) };
    const asked: unknown[] = [];
    const session = (opCall: () => Promise<unknown>): Session => ({
      bound: { spaces: [] } as unknown as Session["bound"],
      close: () => undefined,
      call: (method: string, params?: Record<string, unknown>) => {
        if (method === "op/list") return Promise.resolve(entries);
        asked.push(params?.["space"]);
        return opCall();
      },
    });
    const answers = () => Promise.resolve({});
    const notServed = () =>
      Promise.reject(
        new RpcError(-32000, "x", { code: "space_unavailable", message: "Not served." }),
      );
    const broken = () => Promise.reject(new RpcError(-32603, "Internal error"));
    const open = (entry: number, id: string) => ({ entry, id, state: "open" });

    // A copy beside its original: both share the ID, which names one copy, so the
    // space is asked once, and a failure there fails the check.
    const shared = await requestCheck(session(broken), [open(0, "sp_a"), open(1, "sp_a")]);
    expect(shared.status).toBe("fail");
    expect(asked).toEqual(["sp_a"]);
    asked.length = 0;
    const both = await requestCheck(session(answers), [
      open(0, "sp_a"),
      open(1, "sp_a"),
      open(2, "sp_b"),
    ]);
    expect(both.status).toBe("ok");
    expect(both.detail).toContain("each of your 2 spaces answered");
    expect(asked).toEqual(["sp_a", "sp_b"]);
    expect((await requestCheck(session(broken), [open(2, "sp_b")])).status).toBe("fail");
    // No space served: op/call must still answer with the error body.
    expect((await requestCheck(session(notServed), [])).status).toBe("ok");
    expect((await requestCheck(session(broken), [])).status).toBe("fail");
  });

  test.skipIf(process.platform !== "win32")(
    "ttasksw's give-up record is reported only when it is newer than the service's start",
    async () => {
      const record = join(world.home, "state", "crash", "supervisor-gave-up.json");
      writeFileSync(record, JSON.stringify({ t: "2000-01-01T00:00:00.000Z" }));
      const old = JSON.parse(
        (await runMain(["doctor", "--json"], { home: world.home })).stdout,
      ) as Report;
      expect(status(old, "supervisor")).toBe("ok");
      expect(old.checks.find((c) => c.id === "crashes")?.detail).not.toContain("report");
      writeFileSync(record, JSON.stringify({ t: new Date(Date.now() + 60_000).toISOString() }));
      const fresh = JSON.parse(
        (await runMain(["doctor", "--json"], { home: world.home })).stdout,
      ) as Report;
      expect(status(fresh, "supervisor")).toBe("warn");
    },
    120_000,
  );
});

describe("[A1.5.attachments.doctor] doctor names the files a space lost for good", () => {
  test("a space whose newest backup found files no copy holds is a warning that names them", () => {
    const check = spacesCheck(
      [{ entry: 0, name: "Work", state: "open", lost_files: ["scan.png", "notes.pdf"] }],
      0,
    );
    expect(check.status).toBe("warn");
    expect(check.detail).toBe(
      "Work: open. Neither the space nor its backups hold 2 files its notes attach: scan.png, notes.pdf.",
    );
  });
});

describe("[A2.3.13.cli.doctor-spaces] doctor's spaces row reads as sentences", () => {
  test("each space and each of its messages is a sentence, one after another", () => {
    const check = spacesCheck(
      [
        {
          entry: 0,
          name: "Work",
          state: "unavailable",
          reason: "open_failed",
          message: "The space could not be opened. Try again with: ttasks space open <folder>.",
        },
        { entry: 1, name: "Home", state: "open", backup: { message: "Backups stopped" } },
      ],
      0,
    );
    expect(check.detail).toBe(
      "Work: unavailable (open_failed). The space could not be opened. Try again with: " +
        "ttasks space open <folder>. Home: open. Backups stopped. Run ttasks space list to see " +
        "each space's folder.",
    );
  });
});

describe("[A2.3.1.doctor.damaged] doctor warns of a damaged space", () => {
  test("a damaged space is a warning with its way back, read-only or not open", () => {
    for (const state of ["read_only", "unavailable"]) {
      const check = spacesCheck(
        [{ entry: 0, name: "Work", state, reason: "damaged", message: "Its way back." }],
        0,
      );
      expect(check.status, state).toBe("warn");
      expect(check.detail).toBe(`Work: ${state} (damaged). Its way back.`);
    }
  });
});
