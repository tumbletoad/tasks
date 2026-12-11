// The CLI's help: every command of the verb table and every generated verb has its own
// help, printed the same by `ttasks help <command>` and `ttasks <command> --help`, with its forms
// and flags; a flag the contract requires is marked so; the columns of each help line up. No
// service is needed: help runs nothing.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { CLI_NAME } from "@ttasks/brand";
import { SERVICE_VERBS } from "@ttasks/service/install";
import { CLI_SPEC } from "./args.ts";
import { LOCAL_COMMANDS, shortHelp, verbHelp } from "./help.ts";
import { main, type Io } from "./main.ts";

function recorder(argv: readonly string[]): Io & { out: string; err: string } {
  const io = {
    argv,
    env: {},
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
    readStdin: () => Promise.resolve(""),
    readFile: () => Promise.reject(new Error("no file")),
  };
  return io;
}

async function helpOf(argv: readonly string[]): Promise<string> {
  const io = recorder(argv);
  // A help that started the bridge would wait on stdin: none may.
  expect(await main(io, { mcp: () => Promise.reject(new Error("the bridge started")) })).toBe(0);
  expect(io.err).toBe("");
  return io.out;
}

const COMMANDS = [...CLI_SPEC.verbs.map((v) => v.verb), ...LOCAL_COMMANDS.map((c) => c.name)];

describe("[A2.3.10.cli.help] help for every command", () => {
  test("every command has its own help, the same from help <command> and <command> --help", async () => {
    const list = shortHelp();
    for (const command of COMMANDS) {
      const help = await helpOf(["help", command]);
      expect(help, command).not.toBe(list);
      expect(help, command).toMatch(new RegExp(`^Usage: ttasks ${command}\\b`));
      // The person's computer has one name, as the page's catalogue holds it.
      expect(`${list}${help}`, command).not.toMatch(/\bmachines?\b(?!\.toml)/i);
      expect(await helpOf([command, "--help"]), command).toBe(help);
      expect(await helpOf([command, "-h"]), command).toBe(help);
    }
    // The list names every command once.
    for (const command of COMMANDS) {
      expect(list.match(new RegExp(`^ {2}${command} {2,}`, "gm")), command).toHaveLength(1);
    }
  });

  test("the list shows what a person runs first, and what agents and scripts use under a heading of its own", () => {
    const list = shortHelp();
    const theirs = list.indexOf("\nWhat agents and scripts use:\n");
    expect(list.indexOf("\nWhat you run:\n")).toBeLessThan(theirs);
    const at = (command: string) => list.search(new RegExp(`^ {2}${command} {2,}`, "m"));
    for (const command of ["open", "space", "doctor", "version"]) {
      expect(at(command), command).toBeLessThan(theirs);
    }
    for (const command of ["show", "find", "mcp", "serve"]) {
      expect(at(command), command).toBeGreaterThan(theirs);
    }
  });

  test("version --json prints the version as JSON", async () => {
    const io = recorder(["version", "--json"]);
    expect(await main(io)).toBe(0);
    expect(Object.keys(JSON.parse(io.out) as object)).toEqual(["version", "build"]);
  });

  test("[A2.3.10.cli.help.lines] each command in the list says what it does in a line of its own, so two that share an operation tell apart", () => {
    const lines = shortHelp()
      .split("\n")
      .flatMap((line) => /^ {2}\S+ {2,}(.+)$/.exec(line)?.[1] ?? []);
    expect(lines.length).toBe(new Set(COMMANDS).size);
    expect(new Set(lines).size).toBe(lines.length);
  });

  test("every command the router takes is in the table, so none is left without help", () => {
    // The router is main.ts's one switch: each of its cases is a command a person can type.
    const router = readFileSync(fileURLToPath(new URL("./main.ts", import.meta.url)), "utf8");
    const routed = [...router.matchAll(/^\s+case "([a-z][a-z0-9-]*)":/gm)].map((m) => m[1]);
    expect(routed.length).toBeGreaterThan(5);
    const table = new Set(LOCAL_COMMANDS.map((c) => c.name));
    expect(routed.filter((name) => name !== undefined && !table.has(name))).toEqual([]);
  });

  test("a command's subcommands are in its help, and the service's are the ones it takes", () => {
    for (const command of LOCAL_COMMANDS) {
      for (const sub of command.subcommands ?? []) {
        expect(command.help, `${command.name} ${sub}`).toMatch(
          new RegExp(`(^ {2}|ttasks ${command.name} )${sub}\\b`, "m"),
        );
      }
    }
    const service = LOCAL_COMMANDS.find((c) => c.name === "service");
    expect([...(service?.subcommands ?? [])].sort()).toEqual([...SERVICE_VERBS, "port"].sort());
  });

  test("an operation verb's help marks the flags its contract requires", () => {
    let checked = 0;
    for (const verb of CLI_SPEC.verbs) {
      const help = verbHelp(verb);
      const lines = help.split("\n");
      // A line that does not fit goes on in the next, indented deeper.
      const usage = lines.slice(0, lines.indexOf("")).join(" ");
      for (const flag of verb.flags) {
        const at = lines.findIndex((l) => new RegExp(`^ {2}(-\\w, )?${flag.flag}\\b`).test(l));
        expect(at, `${verb.verb} ${flag.flag}`).toBeGreaterThanOrEqual(0);
        const next = lines.slice(at + 1).findIndex((l) => !/^ {3,}/.test(l));
        const line = lines.slice(at, next < 0 ? undefined : at + 1 + next).join(" ");
        expect(line.endsWith("(required)"), `${verb.verb} ${flag.flag}`).toBe(flag.required);
        // The flags that choose a shared verb's face are in its usage too.
        const chooses = verb.when?.includes(flag.flag) === true;
        expect(usage.includes(` ${flag.flag}`), `${verb.verb} ${flag.flag}`).toBe(
          flag.required || chooses,
        );
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
    // No flag of today's contract is required, so a verb whose flag is shows how one reads.
    const reopen = CLI_SPEC.verbs.find((verb) => verb.verb === "reopen");
    if (reopen === undefined) throw new Error("ttasks reopen is a verb");
    const strict = {
      ...reopen,
      flags: reopen.flags.map((f) => (f.flag === "--reason" ? { ...f, required: true } : f)),
    };
    const lines = verbHelp(strict).split("\n");
    expect(lines[0]).toBe("Usage: ttasks reopen [<task>] --reason <reason> [options]");
    expect(lines.find((line) => line.startsWith("  --reason"))).toMatch(/ \(required\)$/);
  });

  test("a verb's help names what every argument takes: an argument's choices, and the fields only --input carries", () => {
    const flat = (verb: string) => {
      const found = CLI_SPEC.verbs.find((v) => v.verb === verb);
      if (found === undefined) throw new Error(`ttasks ${verb} is a verb`);
      return verbHelp(found).replace(/\n {3,}/gu, " ");
    };
    expect(flat("page")).toMatch(
      /<action> +restore: back from the Trash \(create, edit, append, set, move, trash, restore, link, unlink\)/u,
    );
    expect(flat("set")).toMatch(
      /--input <file or -> +The whole input as JSON; the one way to give description, add_sources/u,
    );
  });

  test("every help fits a terminal 80 columns wide, so no line breaks in the middle of a word", async () => {
    for (const topic of [undefined, ...COMMANDS]) {
      const help = await helpOf(topic === undefined ? ["help"] : ["help", topic]);
      // A command to paste stays whole: a break would spoil it.
      const long = help.split("\n").filter((l) => l.length > 80 && !l.startsWith("  echo "));
      expect(long, topic ?? "the list").toEqual([]);
    }
    // A generated verb's descriptions start in one column.
    const set = CLI_SPEC.verbs.find((v) => v.verb === "set");
    if (set === undefined) throw new Error("ttasks set is a verb");
    const columns = verbHelp(set)
      .split("\n")
      .flatMap((l) => /^ {2}\S.*?\S {2,}(?=\S)/.exec(l)?.[0].length ?? []);
    expect(new Set(columns).size).toBe(1);
  });

  test("ttasks --version prints the version, as ttasks version does", async () => {
    const version = await helpOf(["version"]);
    expect(version).toMatch(/\d+\.\d+\.\d+/);
    expect(await helpOf(["--version"])).toBe(version);
  });

  test("a command that does not exist is named with the command's own name", async () => {
    const io = recorder(["misspelled"]);
    expect(await main(io)).not.toBe(0);
    expect(io.err).toContain(`${CLI_NAME} has no command misspelled.`);
    expect(io.err.match(/\S*tasks\b/gi)).toEqual([CLI_NAME, CLI_NAME]);
    // Its help is refused the same way, not answered with the list as a success.
    const help = recorder(["help", "misspelled"]);
    expect(await main(help)).toBe(2);
    expect(help.out).toBe("");
    expect(help.err).toContain(`${CLI_NAME} has no command misspelled.`);
  });

  test("a mistake in a command's words points to that command's help", async () => {
    for (const [argv, command] of [
      [["space", "lst"], "space"],
      [["setup", "agent"], "setup"],
      [["run", "stop"], "run"],
      [["view"], "view"],
      [["skills", "copy"], "skills"],
      [["find", "--scope", "everything"], "find"],
    ] as const) {
      const io = recorder(argv);
      expect(await main(io), argv.join(" ")).toBe(2);
      expect(io.err, argv.join(" ")).toContain(
        `Run ${CLI_NAME} help ${command} for what it takes.`,
      );
    }
  });

  test("the description column of each help lines up", () => {
    for (const command of LOCAL_COMMANDS) {
      const columns = new Set<number>();
      for (const line of command.help.split("\n")) {
        const found = /^ {2}\S.*?\S( {2,})\S/.exec(line);
        if (found !== null) columns.add(found.index + found[0].length - 1);
      }
      expect([...columns], command.name).toHaveLength(columns.size === 0 ? 0 : 1);
    }
  });
});
