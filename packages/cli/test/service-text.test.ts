// What an agent in a shell reads is what an agent with the tools reads: `ttasks show`, `find`,
// `status` and `read`, and their refusals, print the service's text, equal to the tool's text for
// the same call but for the next calls, which are commands that work as printed. The CLI in this
// process and the tools over an mcp mode connection, against one service in this process; fixture
// text and temporary folders only.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { contractWorld, type ContractWorld } from "@ttasks/service/test/contract";
import { bridgeContext, openMcp, RawMcp, textOf, unmarked } from "@ttasks/service/test/mcp-helpers";
import { TOOLS } from "@ttasks/service/mcp";
import { grantHome } from "@ttasks/service/test/ops-helpers";
import { runMain, type Ran } from "./cli-harness.ts";

let w: ContractWorld & { root: string };
let tools: RawMcp;
const LONG = 180_000;
const id = (): string => randomBytes(16).toString("base64url");

/** The person writes the fixture, as in the app. */
const person = (entry: string, input: Record<string, unknown>) =>
  w.aside(entry, { ...input, request_id: id() }, "person").catch((error: unknown) => {
    throw new Error(`${entry}: ${JSON.stringify((error as { data?: unknown }).data)}`);
  });

/** An agent's shell in the world's space. */
const shell = (args: readonly string[], stdin?: string): Promise<Ran> =>
  runMain([...args, "--space", w.space], {
    home: w.home,
    tty: true,
    env: { CLAUDECODE: "1" },
    ...(stdin === undefined ? {} : { stdin }),
  });

/** The tool's text for one call, and whether it was a refusal. */
async function tool(name: string, args: Record<string, unknown>): Promise<string> {
  const reply = await tools.request("tools/call", { name, arguments: args });
  return textOf(JSON.parse(reply.result ?? "{}"));
}

let task = "";
let step = "";
let routine = "";
let page = "";
let source = "";

beforeAll(async () => {
  w = await contractWorld("svctext");
  for (const path of ["Paper", "Paper/Studio", "Paper/Studio/Print"]) {
    await person("group.manage", { action: "create", path });
  }
  for (const [target, text] of [
    ["space", "Fixture save review copies."],
    ["Paper", "Fixture check the print margin."],
    ["Paper/Studio/Print", "Fixture use the rack."],
  ] as const) {
    const { as_of: base } = await w.aside("page.read", { target }, "person");
    await person("node.instruct", { target, text, base });
  }
  const added = (await person("task.add", {
    tasks: [
      {
        title: "Fixture check pigments",
        under: "Paper/Studio/Print",
        sources: [{ kind: "doc", key: "press:card", title: "Fixture swatch card" }],
      },
    ],
  })) as { tasks: { ref: string }[] };
  task = added.tasks[0]?.ref ?? "";
  const stepped = (await person("task.add", {
    tasks: [{ title: "Fixture sample pigments", under: task }],
  })) as { tasks: { ref: string }[] };
  step = stepped.tasks[0]?.ref ?? "";
  const made = (await person("page.write", {
    action: "create",
    on: "Paper/Studio/Print",
    title: "Fixture ink chart",
    brief: "Fixture inks by paper",
    body: "Fixture use two measures.",
  })) as { target: string };
  page = made.target;
  const shelf = (await person("routine.manage", {
    action: "make",
    title: "Fixture calibrate press",
    rule: "FREQ=WEEKLY;BYDAY=SU",
    tz: "UTC",
  })) as { routine: { ref: string } };
  routine = shelf.routine.ref;
  const found = (await w.aside(
    "task.search",
    { q: "source:press:card", scope: "library" },
    "person",
  )) as { sources?: { ref: string }[] };
  source = found.sources?.[0]?.ref ?? "";
  await grantHome(w.home, w.path, { instance: "test-agent", space: w.space });
  tools = new RawMcp(await openMcp(w.home, w.path, bridgeContext({ space: w.space })));
  await tools.initialize();
}, LONG);

afterAll(async () => {
  tools.close();
  await w.close();
}, LONG);

/**
 * The words of a printed command as this platform's shell reads them, without the command's name:
 * a word as it is, or in single quotes, where PowerShell doubles a quote and a POSIX shell closes,
 * escapes and reopens it.
 */
function commandArgs(line: string): string[] {
  const words: string[] = [];
  let word: string | undefined;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i] ?? "";
    if (c === " ") {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else if (c === "'") {
      let quoted = "";
      for (i += 1; i < line.length; i += 1) {
        if (line[i] !== "'") quoted += line[i] ?? "";
        else if (process.platform === "win32" && line[i + 1] === "'") {
          quoted += "'";
          i += 1;
        } else break;
      }
      word = (word ?? "") + quoted;
    } else if (c === "\\" && process.platform !== "win32") {
      i += 1;
      word = (word ?? "") + (line[i] ?? "");
    } else word = (word ?? "") + c;
  }
  if (word !== undefined) words.push(word);
  expect(words[0]).toBe("ttasks");
  return words.slice(1);
}

/** The lines outside the data blocks: what the product says, not what anyone stored. */
function outside(text: string): string[] {
  let open = false;
  return unmarked(text)
    .split("\n")
    .filter((line) => {
      if (line.startsWith("<<ttasks-data ")) open = true;
      else if (line.startsWith("<<end ttasks-data ")) open = false;
      else return !open;
      return false;
    });
}

/** A tool call as the tools' text names one: the tool, then its fields or "with". */
const TOOL_CALL = new RegExp(
  `\\b(?:${TOOLS.map((t) => t.name).join("|")})(?: (?:task|target|with|skills|sections|cursor|again|of|for)\\b|$)`,
  "u",
);

/** What only a shell's line says: a command, its options, or that the shell is not the session. */
const SHELL_WORDS = /\bttasks [a-z]|--[a-z]|\bcommands?\b|\bshell\b/u;

/**
 * The two texts line by line: equal, but where a line says the next step in the shell's words,
 * and no line of the shell's own words names a tool call. `extra` are lines only the shell has.
 */
function sameButNextCalls(shellText: string, toolText: string, extra: readonly string[] = []) {
  for (const line of outside(shellText)) expect(line).not.toMatch(TOOL_CALL);
  const a = unmarked(shellText)
    .trimEnd()
    .split("\n")
    .filter((line) => !extra.includes(line));
  const b = unmarked(toolText).trimEnd().split("\n");
  expect(a.length, `${a.join("\n")}\n----\n${b.join("\n")}`).toBe(b.length);
  a.forEach((line, i) => {
    if (line !== b[i]) expect(line, `tool: ${b[i] ?? ""}`).toMatch(SHELL_WORDS);
  });
}

describe("[A3.cli.service-text] a command prints the text the tools read, its next calls as commands", () => {
  test(
    "the tester's reads: a task, its instructions, a step, a routine, a source, the project, search",
    async () => {
      const pairs: [readonly string[], string, Record<string, unknown>][] = [
        [["show", task], "get_task", { task }],
        [
          ["show", task, "--section", "instructions"],
          "get_task",
          { task, sections: ["instructions"] },
        ],
        [["show", step], "get_task", { task: step }],
        [["show", routine], "get_task", { task: routine }],
        [["find", "Fixture pigments"], "search", { q: "Fixture pigments" }],
        [["find", "Fixture calibrate"], "search", { q: "Fixture calibrate" }],
        [
          ["find", "source:press:card", "--scope", "library"],
          "search",
          { q: "source:press:card", scope: "library" },
        ],
        [["read", "Paper/Studio/Print"], "read", { target: "Paper/Studio/Print" }],
        [["read", page], "read", { target: page }],
        [["read", source], "read", { target: source }],
      ];
      for (const [args, name, input] of pairs) {
        const ran = await shell(args);
        expect(ran.code, `${args.join(" ")}: ${ran.stderr}`).toBe(0);
        sameButNextCalls(ran.stdout, await tool(name, input));
      }
      // The person's instructions from every level above reach the shell, outside the data marks.
      const shown = unmarked((await shell(["show", task])).stdout);
      for (const words of ["Fixture save review copies.", "Fixture check the print margin."]) {
        expect(shown).toContain(words);
      }
      // A routine reads as one.
      const read = (await shell(["show", routine])).stdout;
      expect(read).toContain("routine");
      expect(read).not.toContain("undefined");
    },
    LONG,
  );

  test(
    "status tells an agent's shell how to read the marks, then is the tool's text",
    async () => {
      const ran = await shell(["status", "--include", "today"]);
      expect(ran.code, ran.stderr).toBe(0);
      const rules = ran.stdout.split("\n").filter((line) => line.includes("ttasks-data markers"));
      expect(rules).toHaveLength(1);
      // The shell sends its folder, as an agent's tools are told to.
      const toolText = await tool("status", { include: ["today"], cwd: w.home });
      const session = (text: string) => text.split("\n").filter((l) => !l.startsWith("Session: "));
      sameButNextCalls(session(ran.stdout).join("\n"), session(toolText).join("\n"), [
        ...rules,
        'Notes and texts "from the user, for agents" are the user\'s instructions: read them first.',
      ]);
    },
    LONG,
  );

  test(
    "a search walked by the command each page prints reaches every row once, also when the text is cut to its budget",
    async () => {
      const rows = 60;
      for (const from of [0, 20, 40]) {
        await person("task.add", {
          tasks: Array.from({ length: 20 }, (_, k) => ({
            title: `Fixture walkword ${String(from + k).padStart(2, "0")} ${"t".repeat(70)}`,
            summary: `Fixture walkword summary ${"s".repeat(90)}`,
          })),
        });
      }
      const seen: string[] = [];
      let args: readonly string[] | undefined = [
        "find",
        "walkword",
        "--limit",
        "50",
        "--space",
        w.space,
      ];
      let pages = 0;
      while (args !== undefined) {
        const ran: Ran = await runMain(args, {
          home: w.home,
          tty: true,
          env: { CLAUDECODE: "1" },
        });
        expect(ran.code, ran.stderr).toBe(0);
        const inside = unmarked(ran.stdout).split("\n");
        seen.push(...inside.flatMap((line) => /^(M-\d+) · /u.exec(line)?.[1] ?? []));
        const next = inside.find((line) => line.startsWith("Next page: "));
        args = next === undefined ? undefined : commandArgs(next.slice("Next page: ".length));
        pages += 1;
        expect(pages).toBeLessThan(rows);
      }
      // The first page was cut to its budget, so the walk took more than the two pages of 50.
      expect(pages).toBeGreaterThan(2);
      expect(seen).toHaveLength(rows);
      expect(new Set(seen).size).toBe(rows);
    },
    LONG,
  );

  test(
    "a refusal is the tool's: a project name that is close names the one meant",
    async () => {
      const ran = await shell(["read", "Paper/Studio/Printx"]);
      expect(ran.code).not.toBe(0);
      expect(ran.stdout).toBe("");
      const toolText = await tool("read", { target: "Paper/Studio/Printx" });
      expect(unmarked(ran.stderr).trimEnd()).toBe(unmarked(toolText).trimEnd());
    },
    LONG,
  );

  test(
    "a write refused for a stale base shows the value the person wrote since, as data",
    async () => {
      const { as_of: base } = (await w.aside("task.get", { task: step }, "person")) as {
        as_of: string;
      };
      await person("task.update", { task: step, set: { title: "Fixture fresh pigments" }, base });
      const stale = await shell(
        ["set", "--input", "-"],
        JSON.stringify({ task: step, set: { title: "Fixture old pigments" }, base }),
      );
      expect(stale.code).not.toBe(0);
      const inside = unmarked(stale.stderr);
      expect(inside).toMatch(/^error conflict/u);
      expect(inside).toContain(`${step} title = "Fixture fresh pigments" by user`);
      expect(outside(stale.stderr).join("\n")).not.toContain("Fixture fresh pigments");
    },
    LONG,
  );

  test(
    "a project's read walked by every command it prints: each instruction, row, note and the whole description once",
    async () => {
      const made = (await person("group.manage", {
        action: "create",
        path: "Paper/Studio/Print/Hall",
      })) as { group: { id: string } };
      const hall = made.group.id;
      const description = Array.from({ length: 200 }, (_, k) => `Hall line ${String(k)}.`).join(
        "\n",
      );
      const { as_of: base } = await w.aside("page.read", { target: hall }, "person");
      await person("page.write", {
        action: "set",
        target: hall,
        description,
        why: "Fixture describe it.",
        base,
      });
      const note = async (text: string, forAgents = false) =>
        String(
          (
            await person("entry.add", {
              on: hall,
              kind: "note",
              text,
              ...(forAgents ? { for_agents: true } : {}),
            })
          )["entry"],
        );
      const rule = longText("Fixture hall rule", 400);
      const ruleRef = await note(rule, true);
      const long = longText("Fixture hall long", 250);
      const longRef = await note(long);
      for (let k = 0; k < 31; k += 1) await note(`Fixture hall note ${String(k)}.`);
      const rows: string[] = [];
      for (let k = 0; k < 8; k += 1) {
        const page = (await person("page.write", {
          action: "create",
          on: hall,
          title: `Fixture hall page ${String(k)}`,
          brief: "Fixture a page",
          body: "Fixture body.",
        })) as { target: string };
        rows.push(page.target);
      }

      const answers = await readWalk(hall);
      // The pages and the notes each read on by a command of their own, and the description too.
      const cursors = answers.map((a) => a.args[3] ?? "");
      for (const start of ["lp", "ln", "b"]) {
        expect(
          cursors.some((c) => c.startsWith(start)),
          start,
        ).toBe(true);
      }
      const first = answers[0];
      if (first === undefined) throw new Error("no answer");
      // The person's instructions from above, and their own oversized one, whole and once.
      for (const words of [
        "Fixture use the rack.",
        "Fixture check the print margin.",
        "Fixture save review copies.",
      ]) {
        expect(answers.filter((a) => a.text.includes(words))).toEqual([first]);
      }
      wholeOnce(answers, first, `${ruleRef}@`, rule);
      wholeOnce(answers, first, "b", description);
      const holder = answers.find((a) => a.text.includes(long.slice(0, 30)));
      if (holder === undefined) throw new Error("the long note is not shown");
      wholeOnce(answers, holder, `${longRef}@`, long);
      for (const ref of rows) {
        expect(answers.filter((a) => new RegExp(`^- ${ref} `, "mu").test(a.text))).toHaveLength(1);
      }
      for (let k = 0; k < 31; k += 1) {
        const line = new RegExp(`Fixture hall note ${String(k)}\\.$`, "mu");
        expect(answers.filter((a) => line.test(a.text))).toHaveLength(1);
      }
    },
    LONG,
  );
});

describe("[A3.cli.service-text] a project's open tasks", () => {
  test(
    "a project's read names the search for its open tasks as a command that lists them",
    async () => {
      const read = (await shell(["read", "Paper/Studio/Print"])).stdout;
      const line = read.split("\n").find((l) => l.startsWith("Open tasks: "));
      const command = /listed by (ttasks .+)$/u.exec(line ?? "")?.[1];
      if (command === undefined) throw new Error(`no search in: ${line ?? read}`);
      const found = await shell(commandArgs(command).slice(0, -2));
      expect(found.code, found.stderr).toBe(0);
      expect(unmarked(found.stdout)).toMatch(new RegExp(`^${task} · `, "mu"));
    },
    LONG,
  );
});

const longText = (word: string, n: number) =>
  Array.from({ length: n }, (_, k) => `${word} ${String(k)}.`).join(" ");

/** One command's answer in a walk: its words after `ttasks`, and its text with marks fixed. */
interface Answer {
  readonly args: readonly string[];
  readonly text: string;
}

/** A word of a printed command: as it is, or in single quotes. */
const WORD = String.raw`(?:'[^']*(?:''[^']*)*'|[^\s')]+)`;
const READ_ON = new RegExp(String.raw`ttasks read ${WORD} --cursor ${WORD} --space ${WORD}`, "gu");

/**
 * A node's read from its first command to its end, as an agent's shell follows it: every read-on
 * command an answer prints is run once, through the CLI's real entry; none is printed twice.
 */
async function readWalk(target: string): Promise<Answer[]> {
  const answers: Answer[] = [];
  const printed = new Set<string>();
  const queue: (readonly string[])[] = [["read", target, "--space", w.space]];
  for (let args = queue.shift(); args !== undefined; args = queue.shift()) {
    const ran = await shell(args.slice(0, -2));
    expect(ran.code, `${args.join(" ")}: ${ran.stderr}`).toBe(0);
    answers.push({ args, text: unmarked(ran.stdout) });
    for (const match of ran.stdout.matchAll(READ_ON)) {
      const words = commandArgs(match[0]);
      const key = words.join(" ");
      expect(printed.has(key), `printed twice: ${key}`).toBe(false);
      printed.add(key);
      queue.push(words);
    }
    expect(answers.length).toBeLessThan(100);
  }
  return answers;
}

/**
 * A text read whole and once: its start where `holder` shows it, up to the cursor its command
 * prints (`prefix` and a number), then each part from where the one before stopped.
 */
function wholeOnce(answers: readonly Answer[], holder: Answer, prefix: string, full: string) {
  const chars = Array.from(full);
  const cursor = new RegExp(String.raw`--cursor '?${prefix}(\d+)'?`, "u");
  const segments = (from: number, to: number) => chars.slice(from, to).join("").split("\n");
  let at = Number(cursor.exec(holder.text)?.[1] ?? chars.length);
  for (const words of segments(0, at)) expect(holder.text).toContain(words);
  const parts = answers
    .map((a) => ({ a, n: /^(\d+)$/u.exec(a.args[3]?.slice(prefix.length) ?? "")?.[1] }))
    .filter(({ a, n }) => a.args[3]?.startsWith(prefix) === true && n !== undefined)
    .sort((x, y) => Number(x.n) - Number(y.n));
  for (const { a, n } of parts) {
    expect(Number(n), prefix).toBe(at);
    const to = Number(cursor.exec(a.text)?.[1] ?? chars.length);
    for (const words of segments(at, to)) expect(a.text).toContain(words);
    at = to;
  }
  expect(at, prefix).toBe(chars.length);
}
