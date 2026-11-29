// A skill read in a shell teaches only commands that run: every command its TTasks part names is
// run through the CLI's real entry against a space of its own, or, for a write, read by the CLI's
// real argument parsing, and every option and verb its text names is one the command line has.
// Fixture text and temporary folders only.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { TAUGHT, TTASKS_PARTS } from "@ttasks/service/skills";
import { contractWorld, type ContractWorld } from "@ttasks/service/test/contract";
import { CLI_SPEC, faceOfInput, parseVerb, splitGlobals, verbSpec, writes } from "../src/args.ts";
import { LOCAL_COMMANDS } from "../src/help.ts";
import { runMain } from "./cli-harness.ts";

const LONG = 180_000;
const id = (): string => randomBytes(16).toString("base64url");

let w: ContractWorld & { root: string };
let fill: Record<string, string> = {};

beforeAll(async () => {
  w = await contractWorld("taught");
  const person = (entry: string, input: Record<string, unknown>) =>
    w.aside(entry, { ...input, request_id: id() }, "person");
  await person("group.manage", { action: "create", path: "Paper" });
  const added = (await person("task.add", {
    tasks: [{ title: "Fixture check pigments", under: "Paper" }],
  })) as { tasks: { ref: string }[] };
  const page = (await person("page.write", {
    action: "create",
    on: "Paper",
    title: "Fixture ink chart",
    brief: "Fixture inks",
    body: "Fixture use two measures.",
  })) as { target: string };
  const status = (await w.aside("space.status", {}, "person")) as {
    efforts?: { key: string }[];
  };
  const task = added.tasks[0]?.ref ?? "";
  fill = {
    "<task>": task,
    "<text>": "Fixture words",
    "<title>": "Fixture title",
    "<ref>": page.target,
    "<name>": "notes",
    "<field>=<value>": "summary=Fixture summary",
    "<field>": "summary",
    "<path>": "Paper",
    "<area>": "Paper",
    "<project>": "Fixture project",
    "<status>": "open",
    "<size>": status.efforts?.[0]?.key ?? "S",
  };
}, LONG);

afterAll(async () => {
  await w.close();
}, LONG);

/** A taught command with the reader's placeholders filled in, as its words and its stdin. */
function filled(words: string, stdin?: string): { argv: string[]; stdin?: string } {
  const put = (text: string) =>
    Object.entries(fill).reduce((t, [key, value]) => t.replaceAll(key, value), text);
  const argv = words.split(" ").map(put);
  return stdin === undefined ? { argv } : { argv, stdin: put(stdin) };
}

describe("[A3.3.6.skills.shell-commands] a skill read in a shell names commands that run", () => {
  test(
    "every command the skills teach runs, or for a write is read whole by the command line",
    async () => {
      expect(TAUGHT.length).toBeGreaterThan(20);
      for (const { words, stdin } of TAUGHT) {
        const { argv, stdin: input } = filled(words, stdin);
        const { globals, rest } = splitGlobals([...argv, "--space", w.space]);
        const [command = "", ...args] = rest;
        const chosen = verbSpec(command, args);
        if (chosen === undefined) throw new Error(`${words}: no command ${command}`);
        const base =
          globals.input === "-" && input !== undefined
            ? (JSON.parse(input) as Record<string, unknown>)
            : undefined;
        const verb = faceOfInput(chosen, base);
        const parsed = await parseVerb(verb, args, () => Promise.resolve(input ?? ""), base).catch(
          (error: unknown) => {
            throw new Error(`${words}: ${String(error)}`);
          },
        );
        if (writes(verb, parsed.input)) continue;
        // A read runs: an agent's shell against the space.
        const ran = await runMain([...argv, "--space", w.space], {
          home: w.home,
          tty: true,
          env: { CLAUDECODE: "1" },
          ...(input === undefined ? {} : { stdin: input }),
        });
        expect(ran.code, `${words}\n${ran.stderr}`).toBe(0);
      }
    },
    LONG,
  );

  test("every option and command a skill's shell text names is the command line's", () => {
    const flags = new Set([
      "--input",
      "--json",
      "--space",
      "--request-id",
      ...CLI_SPEC.verbs.flatMap((v) => v.flags.map((f) => f.flag)),
    ]);
    const verbs = new Set([
      ...CLI_SPEC.verbs.map((v) => v.verb),
      ...LOCAL_COMMANDS.map((c) => c.name),
    ]);
    const sizes = [
      { key: "S" },
      { key: "M", time: { minutes: 240 }, about: "One sitting" },
    ] as never;
    for (const tree of [true, false]) {
      for (const [name, part] of Object.entries(TTASKS_PARTS)) {
        const text = part({ sizes, tree, commandLine: true }, "", false).ttasks.join("\n");
        for (const [flag] of text.matchAll(/--[a-z][a-z-]*/gu)) {
          expect(flags.has(flag), `${name}: ${flag}`).toBe(true);
        }
        for (const [, verb] of text.matchAll(/\bttasks ([a-z-]+)/gu)) {
          expect(verbs.has(verb ?? ""), `${name}: ttasks ${verb ?? ""}`).toBe(true);
        }
      }
    }
  });
});
