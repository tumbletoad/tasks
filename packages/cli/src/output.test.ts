// Exit codes and output: every error code exits with its class's code,
// --json prints exactly one document, people's text names the space of every write, diagnostics
// go to stderr. Fixture text only.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import {
  ERROR_CODES,
  EXIT_CODES,
  messageWithHint,
  outputJsonSchema,
  registry,
  type ErrorCode,
} from "@ttasks/contracts";
import { RpcError, LocalError } from "@ttasks/bridge/protocol";
import { SLOTS, main, type Io } from "./main.ts";
import { local } from "./migrations.ts";
import { bodyOf, exitCodeOf, printError, render } from "./output.ts";
import { asAppError, printsServiceText } from "./verbs.ts";

function recorder(
  argv: readonly string[] = [],
  env: Record<string, string> = {},
  stdin = "",
): Io & { out: string; err: string } {
  const io = {
    argv,
    env,
    cwd: process.cwd(),
    platform: process.platform,
    tty: { stdin: false, stdout: false, stderr: false },
    pid: process.pid,
    out: "",
    err: "",
    stdout(text: string) {
      io.out += text;
    },
    stderr(text: string) {
      io.err += text;
    },
    readStdin: () => Promise.resolve(stdin),
    readFile: () => Promise.reject(new Error("no file")),
  };
  return io;
}

describe("[A2.3.10.cli.exit-codes] exit codes and output", () => {
  test("every error code exits with its class's code", () => {
    const expected: Record<string, number> = {
      invalid_input: 2,
      not_found: 3,
      ambiguous: 3,
      unbound: 9,
      launch_unknown: 3,
      conflict: 4,
      wrong_tool: 2,
      forbidden: 5,
      request_id_conflict: 4,
      applied_earlier: 4,
      too_large: 2,
      cursor_expired: 3,
      space_unavailable: 8,
      service_unavailable: 6,
      read_only: 8,
      op_unknown: 7,
      internal: 1,
    };
    for (const code of Object.keys(ERROR_CODES) as ErrorCode[]) {
      expect(exitCodeOf({ code, message: "x" }), code).toBe(expected[code]);
    }
    for (const reason of ["restart_session", "service_too_old"]) {
      expect(exitCodeOf({ code: "service_unavailable", message: "x", data: { reason } })).toBe(
        EXIT_CODES.version,
      );
    }
    for (const reason of [
      "not_running",
      "unreachable",
      "untrusted_endpoint",
      "connection_lost",
      "starting",
    ]) {
      expect(exitCodeOf({ code: "service_unavailable", message: "x", data: { reason } })).toBe(
        EXIT_CODES.service,
      );
    }
  });

  test("transport and protocol failures become registry error bodies", () => {
    expect(bodyOf(asAppError(new LocalError("service_too_old", "refused")))).toMatchObject({
      code: "service_unavailable",
      data: { reason: "service_too_old", retryable: false },
    });
    expect(bodyOf(new RpcError(-32000, "x", { code: "conflict", message: "Read again." }))).toEqual(
      {
        code: "conflict",
        message: "Read again.",
      },
    );
    expect(bodyOf(new RpcError(-32601, "Method not found")).code).toBe("op_unknown");
    expect(bodyOf(new Error("Fixture secret text"))).toEqual({
      code: "internal",
      message: "Something went wrong.",
      hint: "Run: ttasks doctor",
    });
  });

  test("--json prints one document on stdout, with the class; text goes to stderr", () => {
    const json = recorder();
    expect(
      printError(json, true, {
        code: "conflict",
        message: "Read again.",
        data: { cause: "VERSION_CONFLICT" },
      }),
    ).toBe(4);
    expect(JSON.parse(json.out)).toEqual({
      error: {
        code: "conflict",
        class: "conflict",
        message: "Read again.",
        data: { cause: "VERSION_CONFLICT" },
      },
    });
    expect(json.err).toBe("");
    const text = recorder();
    printError(text, false, { code: "not_found", message: "No task.", hint: "Check it." });
    expect(text.out).toBe("");
    expect(text.err).toBe("error not_found: No task. Check it.\n");
  });

  test("ttasks brief prints the pointer brief, ready to paste, or how its launch stands", () => {
    const launch = { reference: "L7KQ21", state: "dispatched" };
    expect(render("launch.open", { launch, copy: "TTasks task M-14\nFolder: x" }, "Mira")).toBe(
      "TTasks task M-14\nFolder: x\n",
    );
    expect(render("launch.open", { launch: { ...launch, state: "prepared" } }, "Mira")).toBe(
      "Launch L7KQ21: prepared\n",
    );
    // An Open that could not carry what its instance sets says what it left out.
    expect(
      render(
        "launch.open",
        { launch: { ...launch, left_out: ["read-only", "environment"] } },
        "Mira",
      ),
    ).toBe(
      `Launch L7KQ21: dispatched\nOpened without your read-only setting and your environment variables, which this way of opening cannot carry. A terminal can, where one is set up: see ${CLI_NAME} doctor.\n`,
    );
  });

  test("the Trash names its routines after its tasks, and is not empty with a routine alone", () => {
    const routine = {
      id: "t_8c2e6g0j4m8p2s6v0x4z8b2d6f",
      ref: "M-21",
      title: "Water the plants",
      repeat: "Every Saturday",
      version: 9,
      under: "Home",
      removed: { id: "op_1", at: "2026-12-05T10:00:00.000Z", by: "user", count: 1 },
    };
    expect(render("task.trash", { rows: [], routines: [routine] }, "Mira")).toBe(
      "Routines:\n  M-21  Water the plants · Every Saturday  (Home)\n" +
        "Bring one back: ttasks restore <ref>\n",
    );
  });

  test("the Trash says when each change was made in local time, and the command that brings back all of a change", () => {
    const at = "2026-12-05T10:00:00.000Z";
    const two = { id: "op_2", at, by: "user", count: 2 };
    const one = { id: "op_3", at, by: "claude", count: 1 };
    const rows = [
      { ref: "M-12", title: "Pay the rent", removed: two },
      { ref: "M-13", title: "Book the dentist", under: "Home", removed: two },
      { ref: "M-14", title: "Old draft", removed: one },
    ];
    expect(render("task.trash", { rows, routines: [] }, "Mira")).toBe(
      [
        `2 tasks here from your change, ${local(at)}`,
        "  M-12  Pay the rent",
        "  M-13  Book the dentist  (Home)",
        "  All 2: ttasks restore --change op_2",
        `1 task here from claude's change, ${local(at)}`,
        "  M-14  Old draft",
        "Bring one back: ttasks restore <ref>",
        "",
      ].join("\n"),
    );
  });

  test("no service: exit 6 with the no-service message, tasks alone still answers, and --help needs none", async () => {
    const home = mkdtempSync(join(tmpdir(), "kc-"));
    try {
      const json = recorder(["status", "--json"], { TTASKS_HOME: home });
      expect(await main(json)).toBe(6);
      expect(JSON.parse(json.out)).toMatchObject({
        error: {
          code: "service_unavailable",
          class: "service",
          hint: "ttasks service start",
          data: { reason: "not_running" },
        },
      });
      const text = recorder(["status"], { TTASKS_HOME: home });
      expect(await main(text)).toBe(6);
      // The message and its hint, each said once.
      expect(text.err).toBe(
        "error service_unavailable: TTasks's service is not running. Run: ttasks service start\n",
      );
      const bare = recorder([], { TTASKS_HOME: home });
      expect(await main(bare)).toBe(0);
      expect(bare.out).toContain("not running");
      // Help needs no service: --help prints the help that ttasks help prints, and nothing else.
      const help = recorder(["--help"], { TTASKS_HOME: home });
      expect(await main(help)).toBe(0);
      const asked = recorder(["help"], { TTASKS_HOME: home });
      expect(await main(asked)).toBe(0);
      expect(help.out).toBe(asked.out);
      expect(help.out).not.toContain("not running");
      const unknown = recorder(["frobnicate"], { TTASKS_HOME: home });
      expect(await main(unknown)).toBe(2);
      // A slot no step has filled yet is a usage error. `mcp` is filled (the bridge, mcp.test.ts).
      for (const [name, command] of Object.entries(SLOTS)) {
        if (command !== undefined) continue;
        const slot = recorder([name], { TTASKS_HOME: home });
        expect(await main(slot), name).toBe(2);
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("usage errors stay usage errors, as one JSON document, whatever --input holds", async () => {
    const home = mkdtempSync(join(tmpdir(), "kc-"));
    const run = async (argv: string[], stdin = "") => {
      const io = recorder(argv, { TTASKS_HOME: home }, stdin);
      const code = await main(io);
      return { code, out: io.out, err: io.err };
    };
    const usage = { error: { code: "invalid_input", class: "usage" } };
    try {
      // stdin is read once: `--input -` and a text argument `-` cannot both read it.
      const twice = await run(
        ["add", "-", "--input", "-", "--json"],
        JSON.stringify({ tasks: [{ title: "Fixture title" }] }),
      );
      expect(twice.code).toBe(2);
      expect(JSON.parse(twice.out)).toMatchObject(usage);

      // A request ID from --input is checked as --request-id is, and never printed.
      const forged = await run(
        ["log", "M-1", "Fixture entry", "--input", "-", "--json"],
        JSON.stringify({ request_id: "Fixture secret text\nFORGED DIAGNOSTIC" }),
      );
      expect(forged.code).toBe(2);
      expect(JSON.parse(forged.out)).toMatchObject(usage);
      expect(forged.out + forged.err).not.toContain("Fixture secret");

      // A field of --input that is not the object or list an argument needs.
      for (const [argv, input] of [
        [["set", "M-1", "brief=Fixture"], { set: "bad" }],
        [["add", "Fixture"], { tasks: "bad" }],
        [["add", "Fixture"], { tasks: ["bad"] }],
        [["set", "M-1", "--clear", "due"], { clear: "bad" }],
      ] as const) {
        const ran = await run([...argv, "--input", "-", "--json"], JSON.stringify(input));
        expect(ran.code, argv.join(" ")).toBe(2);
        expect(JSON.parse(ran.out)).toMatchObject(usage);
      }

      // doctor's usage error is one JSON document too.
      const doctor = await run(["doctor", "--frobnicate", "--json"]);
      expect(doctor.code).toBe(2);
      expect(JSON.parse(doctor.out)).toMatchObject(usage);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("[A3.3.4.prefs.tool] ttasks prefs prints for a person", () => {
  test("keys with their values or shapes", () => {
    const got = render(
      "prefs.manage",
      {
        action: "get",
        as_of: "1.1046.5n0w8k3q",
        prefs: [
          { key: "tasks.dedupe_window_days", value: 30, is_default: true },
          { key: "tasks.statuses", value: ["open", "parked"] },
        ],
      },
      "Mira",
    );
    expect(got).toBe('tasks.dedupe_window_days: 30 (default)\ntasks.statuses: ["open","parked"]\n');
    const described = render(
      "prefs.manage",
      {
        action: "describe",
        as_of: "1.1046.5n0w8k3q",
        prefs: [
          { key: "tasks.statuses", summary: "The statuses", shape: "a list of 1 to 12 keys" },
        ],
      },
      "Mira",
    );
    expect(described.split("\n")[0]).toBe("tasks.statuses: The statuses (a list of 1 to 12 keys)");
  });

  test("a command it tells the person to run next names the space this one was run for", () => {
    const asked = { space: "Second space", person: true, platform: "linux" as const };
    // Without the space, the pasted command would act on the default space's task of that reference.
    const removed = render(
      "note.remove",
      { result: "removed", note: "n1", task: "M-13" },
      "Second space",
      asked,
    );
    expect(removed).toContain("ttasks note M-13 --put-back 1 --space 'Second space'");
    // In the default space nothing is added.
    expect(
      render("note.remove", { result: "removed", note: "n1", task: "M-13" }, "Mira", {
        platform: "linux",
      }),
    ).toContain("put it back with ttasks note M-13 --put-back 1" + String.fromCharCode(10));
  });

  test("[A3.3.4.prefs.set] a set says what changed from and to, or that nothing did", () => {
    const row = { key: "tasks.effort_scale", value: ["XS", "S", "M", "L", "XL"], default: [] };
    const set = (changed: unknown[]) =>
      render(
        "prefs.manage",
        { action: "set", as_of: "1.1046.5n0w8k3q", prefs: [row], result: "updated", changed },
        "Mira",
      );
    expect(
      set([{ key: "tasks.effort_scale", from: ["S", "M", "L"], to: ["XS", "S", "M", "L", "XL"] }]),
    ).toBe('tasks.effort_scale: ["S","M","L"] → ["XS","S","M","L","XL"]\n');
    expect(set([])).toBe(
      'Nothing changed: the value was so already.\ntasks.effort_scale: ["XS","S","M","L","XL"]\n',
    );
  });
});

describe("[A3.3.5.error-text] a message and its hint, each said once", () => {
  test("a full stop between them, Run: before a bare command, a hint the message says left out", () => {
    expect(
      messageWithHint("A field changed after the base: read again", "Read it.", "ttasks"),
    ).toBe("A field changed after the base: read again. Read it.");
    expect(messageWithHint("The service is not running.", "ttasks service start", "ttasks")).toBe(
      "The service is not running. Run: ttasks service start",
    );
    expect(
      messageWithHint(
        "The service is not running. Start it with: ttasks service start",
        "ttasks service start",
        "ttasks",
      ),
    ).toBe("The service is not running. Start it with: ttasks service start.");
    expect(messageWithHint("Something went wrong!", undefined, "ttasks")).toBe(
      "Something went wrong!",
    );
    expect(messageWithHint("Gone", "  ", "ttasks")).toBe("Gone.");
    // A message that ends with a colon is finished by its hint, else by a full stop.
    expect(messageWithHint("Could not start:", "ttasks doctor", "ttasks")).toBe(
      "Could not start: ttasks doctor",
    );
    expect(messageWithHint("Could not start:", undefined, "ttasks")).toBe("Could not start.");
    // An empty message is its hint alone, with no space before it.
    expect(messageWithHint("", "ttasks doctor", "ttasks")).toBe("Run: ttasks doctor");
    expect(messageWithHint(" ", "Read it again.", "ttasks")).toBe("Read it again.");
    // Only a message that ends with the hint says it already: one that names the command for
    // another reason keeps the hint.
    expect(messageWithHint("ttasks doctor failed", "ttasks doctor", "ttasks")).toBe(
      "ttasks doctor failed. Run: ttasks doctor",
    );
    expect(messageWithHint("Run: xttasks doctor", "ttasks doctor", "ttasks")).toBe(
      "Run: xttasks doctor. Run: ttasks doctor",
    );
    expect(messageWithHint("Read it again. Then wait", "Read it again.", "ttasks")).toBe(
      "Read it again. Then wait. Read it again.",
    );
  });

  test("every printed error joins its message and hint by that rule", () => {
    const io = recorder();
    printError(io, false, {
      code: "conflict",
      message: "A field changed after the base: read again",
      hint: "Read the task again, then send the change with a new request ID.",
    });
    expect(io.err).toBe(
      "error conflict: A field changed after the base: read again. Read the task again, then send the change with a new request ID.\n",
    );
  });
});

describe("[A7.3.2.cli.laid-out] a person's error at a terminal wraps at words, a pipe's is whole", () => {
  test("each line fits 80 columns and keeps every word; in a pipe it stays one line", () => {
    const message = `The release could not be read: ${"word ".repeat(30).trim()}.`;
    const terminal = recorder();
    printError({ ...terminal, tty: { stdin: true, stdout: true, stderr: true } }, false, {
      code: "not_found",
      message,
    });
    const lines = terminal.err.trimEnd().split("\n");
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.filter((line) => line.length > 80)).toEqual([]);
    expect(lines.join(" ")).toBe(`error not_found: ${message}`);
    const pipe = recorder();
    printError(pipe, false, { code: "not_found", message });
    expect(pipe.err).toBe(`error not_found: ${message}\n`);
  });
});

describe("[A3.answers.absent] a write's answer prints without any field it may leave out", () => {
  /**
   * `value` without every field its JSON schema does not require, at every depth, but a draft's
   * reference: only a proposal's draft has none, and it is not added.
   */
  function bare(schema: Record<string, unknown>, value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((v) => bare((schema["items"] ?? {}) as Record<string, unknown>, v));
    }
    const properties = schema["properties"] as Record<string, Record<string, unknown>> | undefined;
    if (typeof value !== "object" || value === null || properties === undefined) return value;
    const required = new Set([...((schema["required"] ?? []) as string[]), "ref"]);
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => required.has(key))
        .map(([key, v]) => [key, bare(properties[key] ?? {}, v)]),
    );
  }

  test("every write's example answer, with every field it may leave out left out, prints", () => {
    // The writes the command line prints itself; the others print the service's text.
    const own = registry.filter(
      (e) =>
        e.kind === "write" && e.faces.cli !== undefined && !printsServiceText(e.name, {}, true),
    );
    for (const entry of own) {
      entry.examples.forEach((ex, i) => {
        const key = `${entry.name} ${String(i)}`;
        const answer = bare(outputJsonSchema(entry), ex.output) as Record<string, unknown>;
        expect(entry.output.safeParse(answer).success, key).toBe(true);
        expect(render(entry.name, answer, "Mira"), key).not.toContain("undefined");
      });
    }
  });

  test("a request ID with no receipt may be sent again, and one another version applied may not", () => {
    expect(render("receipt.get", { found: false }, "Mira")).toBe(
      "No receipt for that request ID in this writer scope: nothing was written under it, and the request can be sent again.\n",
    );
    const io = recorder();
    const code = printError(io, false, {
      code: "applied_earlier",
      message: `Another version of ${PRODUCT_NAME} applied this request before (M-14): nothing was written now.`,
      hint: "Do not send it again under a new request ID. Read the task for how it is now.",
      data: { request: "fixture-request-000001", receipt: { found: true, results: [] } },
    });
    expect(io.err).toBe(
      `error applied_earlier: Another version of ${PRODUCT_NAME} applied this request before (M-14): nothing was written now. Do not send it again under a new request ID. Read the task for how it is now.\n`,
    );
    expect(code).toBe(EXIT_CODES.conflict);
  });
});
