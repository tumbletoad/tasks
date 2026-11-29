// Every command TTasks prints or teaches a shell works as printed, in the space it was asked in:
// the skills' commands, and the next steps and ways out of ordinary answers, read in a space whose
// name has a space and an apostrophe. Each is read by the CLI's real argument parsing, in this
// platform's shell and on Windows in a POSIX shell (Git Bash) too, and each read runs. Fixture text
// and temporary folders only.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { taught, TTASKS_PARTS } from "@ttasks/service/skills";
import { contractWorld, type ContractWorld } from "@ttasks/service/test/contract";
import { classSession, ownSpace } from "@ttasks/service/test/ops-helpers";
import { agentGivesBase } from "@ttasks/contracts";
import { CLI_SPEC, faceOfInput, parseVerb, splitGlobals, verbSpec, writes } from "../src/args.ts";
import { LOCAL_COMMANDS } from "../src/help.ts";
import { runMain, shellWords, SHELL, type Ran } from "./cli-harness.ts";

const LONG = 240_000;
const id = (): string => randomBytes(16).toString("base64url");
const NAME = "Maker's Studio";
/** A project whose name a shell needs quoted. */
const RACK = "Paper/Binder's Rack";

let w: ContractWorld & { root: string };
let space = "";
let fill: Record<string, string> = {};
let refs: Record<"task" | "other" | "holder" | "step" | "routine" | "source", string>;

/** A call as the person, in the studio space: a write with a new request ID. */
async function person(entry: string, input: Record<string, unknown>, read = false) {
  const session = await classSession(w.home, w.path, "cli-interactive");
  try {
    return await session.call(
      "op/call",
      { op: entry, input: read ? input : { ...input, request_id: id() }, space },
      { timeoutMs: 60_000 },
    );
  } finally {
    session.close();
  }
}

/** A command in an agent's shell, or a person's terminal, in the studio space by its name. */
const run = (args: readonly string[], agent = true, stdin?: string): Promise<Ran> =>
  runMain(args, {
    home: w.home,
    cwd: w.portal,
    tty: true,
    env: agent ? { CLAUDECODE: "1" } : {},
    ...(stdin === undefined ? {} : { stdin }),
  });

beforeAll(async () => {
  w = await contractWorld("taught");
  const user = await classSession(w.home, w.path, "cli-interactive");
  try {
    space = (await ownSpace(user, w.home, { name: NAME, path: join(w.root, "s", "studio") })).space
      .id;
  } finally {
    user.close();
  }
  await person("group.manage", { action: "create", path: "Paper/Studio/Print" });
  await person("group.manage", { action: "create", path: RACK });
  const { as_of: described } = (await person("page.read", { target: RACK }, true)) as {
    as_of: string;
  };
  await person("page.write", {
    action: "set",
    target: RACK,
    description: "Fixture the person's description.",
    base: described,
  });
  const added = (await person("task.add", {
    tasks: [
      { title: "Fixture check pigments", under: "Paper/Studio/Print", summary: "Fixture rack" },
      { title: "Fixture wipe rollers", under: "Paper/Studio/Print" },
      {
        title: "Fixture keyed source",
        under: "Paper/Studio/Print",
        sources: [{ kind: "doc", key: "studio:card", title: "Fixture card" }],
      },
    ],
  })) as { tasks: { ref: string }[] };
  const [task = "", other = "", holder = ""] = added.tasks.map((t) => t.ref);
  const refOf = (made: unknown) => (made as { tasks: { ref: string }[] }).tasks[0]?.ref ?? "";
  const step = refOf(
    await person("task.add", { tasks: [{ title: "Fixture sample pigments", under: task }] }),
  );
  const routine = refOf(
    await person("task.add", { tasks: [{ title: "Fixture calibrate", repeat: "every saturday" }] }),
  );
  const found = (await person(
    "task.search",
    { q: "source:studio:card", scope: "library" },
    true,
  )) as { sources?: { ref: string }[] };
  const page = (await person("page.write", {
    action: "create",
    on: "Paper/Studio/Print",
    title: "Fixture ink chart",
    brief: "Fixture inks",
    body: "Fixture use two measures.",
  })) as { target: string };
  const status = (await person("space.status", {}, true)) as { efforts?: { key: string }[] };
  const listed = (await person("group.manage", { action: "list" }, true)) as {
    projects: { id: string; path?: string }[];
  };
  fill = {
    "<task>": task,
    "<text>": "Fixture words",
    "<title>": "Fixture title",
    "<ref>": page.target,
    "<page-ref>": page.target,
    "<name>": "notes",
    "<field>=<value>": "summary=Fixture summary",
    "<field>": "summary",
    "<path>": "Paper",
    "<area>": "Paper",
    "<project>": "Paper/Studio/Print",
    "<project-id>": listed.projects.find((p) => p.path === "Paper")?.id ?? "",
    "<status>": "open",
    "<size>": status.efforts?.[0]?.key ?? "S",
    "<rule>": "every sunday",
    "<as_of>": "1.1.aaaaaaaa",
    "<number>": "1",
    "<why>": "Fixture-why",
    "<names>": "working-a-task",
    "<to>": "Fixture renamed",
    "<folder>": w.portal,
  };
  refs = { task, other, holder, step, routine, source: found.sources?.[0]?.ref ?? "" };
}, LONG);

afterAll(async () => {
  await w.close();
}, LONG);

/** A printed line's words after `ttasks`, the reader's placeholders filled in. */
function wordsOf(line: string): string[] {
  const read = shellWords(line, SHELL);
  // A line printed on Windows reads the same in Git Bash: no word there needs its own quoting.
  if (process.platform === "win32") expect(shellWords(line, "posix"), line).toEqual(read);
  expect(read[0], line).toBe("ttasks");
  // `show <ref>` reads a task or a routine, `read <ref>` a page.
  const own = read[1] === "show" ? { ...fill, "<ref>": fill["<task>"] ?? "" } : fill;
  return read
    .slice(1)
    .map((word) => Object.entries(own).reduce((t, [key, value]) => t.replaceAll(key, value), word));
}

/**
 * A printed command, read whole by the command line's own parsing and in the space it was asked
 * in; a read is also run in an agent's shell. A write is run only by `written`.
 */
async function works(line: string, stdin?: string): Promise<void> {
  const argv = wordsOf(line);
  const { globals, rest } = splitGlobals(argv);
  expect(globals.space, line).toBe(space);
  const [command = "", ...args] = rest;
  const chosen = verbSpec(command, args);
  if (chosen === undefined) throw new Error(`${line}: no command ${command}`);
  const input = stdin === undefined ? undefined : (JSON.parse(stdin) as Record<string, unknown>);
  const base = globals.input === "-" ? (input ?? {}) : undefined;
  const verb = faceOfInput(chosen, base);
  const parsed = await parseVerb(verb, args, () => Promise.resolve(stdin ?? ""), base).catch(
    (error: unknown) => {
      throw new Error(`${line}: ${String(error)}`);
    },
  );
  if (writes(verb, parsed.input)) return;
  const ran = await run(argv, true, stdin);
  expect(ran.code, `${line}\n${ran.stderr}`).toBe(0);
}

/**
 * A printed write an agent's shell sends with the base of its own read, run there with the base
 * of a real read of what it changes: it changes what it says it does.
 */
async function written(line: string): Promise<void> {
  const words = wordsOf(
    line.includes("--remove-source") ? line.replace("<task>", refs.holder) : line,
  );
  const [verb = "", target = ""] = words;
  const read =
    verb === "set"
      ? ["show", target]
      : verb === "page"
        ? ["read", words[2] ?? ""]
        : ["area", "list"];
  const base = /as_of (\S+)/u.exec((await run([...read, "--space", space])).stdout)?.[1] ?? "";
  const argv = words.map((word) => (word === fill["<as_of>"] ? base : word));
  const ran = await run(argv);
  expect(ran.code, `${line}\n${ran.stderr}`).toBe(0);
}

/** The words of a printed line that a writer of it would send with an agent's own base. */
const agentBased = (line: string): boolean => {
  const [, verb = "", action] = shellWords(line, SHELL);
  return agentGivesBase(verb, action) && line.includes("--base <as_of>");
};

/** The command line's own verbs: a command naming one acts in a space, and must say which. */
const SPACED = new Set(CLI_SPEC.verbs.map((v) => v.verb));

/**
 * Every command a text names, found by its verb and whatever follows: each names the space it was
 * asked in, by its ID here, however it ends.
 */
function namesTheSpace(text: string): number {
  let found = 0;
  for (const line of text.split("\n")) {
    for (const m of line.matchAll(/\bttasks ([a-z][a-z-]*)(?=[ .,;)]|$)/gu)) {
      if (!SPACED.has(m[1] ?? "")) continue;
      const rest = line.slice(m.index);
      const next = rest.indexOf(" ttasks ", 1);
      const command = next < 0 ? rest : rest.slice(0, next);
      expect(command, line).toContain(`--space ${space}`);
      found += 1;
    }
  }
  return found;
}

/** Every command a text prints in a space, as printed: each ends with that space. */
const printed = (text: string): string[] =>
  [...text.matchAll(/ttasks [a-z][a-z-]*(?:(?! ttasks )[^\n])*? --space [A-Za-z0-9_]+/gu)].map(
    (m) => m[0],
  );

describe("[A3.3.6.skills.shell-commands] every command a shell is taught or told runs as printed", () => {
  test(
    "every command the skills teach, in an agent's shell and a person's terminal",
    async () => {
      for (const person of [false, true]) {
        const list = taught({ face: "cli", platform: process.platform, space, person });
        expect(list.length).toBeGreaterThan(20);
        for (const { printed: line, stdin } of list) {
          await works(line, stdin === undefined ? undefined : fillText(stdin));
        }
      }
    },
    LONG,
  );

  test(
    "the next steps and ways out of ordinary answers in a space named with an apostrophe",
    async () => {
      const S = ["--space", NAME];
      const { task, other, step, routine, source } = refs;
      const asOf = async (ref: string) =>
        /· as_of (\S+)/u.exec((await run(["show", ref, ...S])).stdout)?.[1] ?? "";
      const texts: string[] = [];
      const say = async (args: readonly string[], agent = true, stdin?: string) => {
        const ran = await run([...args, ...S], agent, stdin);
        texts.push(ran.stdout, ran.stderr);
        return ran;
      };
      for (const skill of Object.keys(TTASKS_PARTS)) await say(["status", "--skill", skill]);
      await say(["status"]);
      await say(["status", "--skill", "no-such-skill"]);
      await say(["show", task]);
      await say(["show", step]);
      await say(["show", routine]);
      await say(["show", routine], false);
      await say(["show", `${task.split("-")[0] ?? ""}-999`]);
      await say(["show", step, "--section", "notes"]);
      await say(["read", "Paper/Studio/Print"]);
      await say(["read", "space"]);
      await say(["read", fill["<ref>"] ?? ""]);
      await say(["find", "parent:nothing"]);
      await say(["find", "Fixture", "--limit", "1"]);
      await say(["find", "source:studio:card", "--scope", "library"]);
      await say(["area", "list"]);
      // A change without a base, then one from a read the person changed since.
      await say(["set", other, "summary=Fixture agent's words"]);
      const stale = await asOf(other);
      await person("task.update", {
        task: other,
        set: { summary: "Fixture person's" },
        base: stale,
      });
      await say(["set", other, "summary=Fixture agent's words", "--base", stale]);
      // A finish with open steps, without a library, and of a task finished already.
      await say(["done", task, "--outcome", "Fixture checked."]);
      await say(["done", other, "--outcome", "Fixture checked."]);
      await say(["set", other, "summary=Fixture after", "--base", await asOf(other)]);
      await say(["done", other, "--outcome", "Fixture another."]);
      await say(["show", other]);
      await say(["page", "trash", source, "--why", "Fixture tidy"]);
      await say(["add", "Fixture plain add"]);
      // Replacements without a base, and a page's from a read the person changed since: each
      // names the read that gives one, a project by its ID where its name needs quoting.
      await say(["area", "rename", "Paper", "Fixture other"]);
      await say(["page", "set", RACK, "--description", "Fixture agent's", "--why", "Fixture"]);
      const page = fill["<ref>"] ?? "";
      const read = await run(["read", page, ...S]);
      const pageBase = /as_of (\S+)/u.exec(read.stdout)?.[1] ?? "";
      await person("page.write", {
        action: "set",
        target: page,
        body: "Fixture the person's body.",
        base: pageBase,
      });
      await say([
        "page",
        "set",
        page,
        "--body",
        "Fixture agent's",
        "--why",
        "Fixture",
        "--base",
        pageBase,
      ]);
      // Every command named anywhere names the space, also one the extractor below would miss.
      const all = texts.join("\n");
      expect(namesTheSpace(all)).toBeGreaterThan(60);
      expect(all).not.toMatch(/--space '/u);
      const lines = [...new Set(texts.flatMap(printed))];
      expect(lines.length).toBeGreaterThan(40);
      for (const line of lines) await works(line);
      // The printed writes an agent sends with its own base run with a real read's, a rename last.
      const based = lines.filter((line) => agentBased(line) && !line.includes("--input"));
      for (const want of ["ttasks set ", "ttasks page set ", "ttasks area rename "]) {
        expect(
          based.some((line) => line.startsWith(want)),
          want,
        ).toBe(true);
      }
      const order = (line: string) => (line.startsWith("ttasks area rename") ? 1 : 0);
      for (const line of based.sort((a, b) => order(a) - order(b))) await written(line);
      // The cold start says how to find a space, which no space can carry.
      const cold = await run(["status"]);
      expect(cold.stderr).toContain("ttasks space list");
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
    for (const person of [false, true]) {
      const commandLine = {
        face: "cli",
        platform: process.platform,
        space: "sp_x",
        person,
      } as const;
      for (const tree of [true, false]) {
        for (const [name, part] of Object.entries(TTASKS_PARTS)) {
          const text = part({ sizes, tree, commandLine }, "", false).ttasks.join("\n");
          for (const [flag] of text.matchAll(/--[a-z][a-z-]*/gu)) {
            expect(flags.has(flag), `${name}: ${flag}`).toBe(true);
          }
          for (const [, verb] of text.matchAll(/\bttasks ([a-z-]+)/gu)) {
            expect(verbs.has(verb ?? ""), `${name}: ttasks ${verb ?? ""}`).toBe(true);
          }
        }
      }
    }
  });
});

/** A taught command's stdin with the reader's placeholders filled in. */
const fillText = (text: string): string =>
  Object.entries(fill).reduce((t, [key, value]) => t.replaceAll(key, value), text);
