// What an agent in a shell reads is what an agent with the tools reads: `ttasks show`, `find`,
// `status` and `read`, and their refusals, print the service's text, equal to the tool's text for
// the same call but for the next calls, which are commands that work as printed. The CLI in this
// process and the tools over an mcp mode connection, against one service in this process; fixture
// text and temporary folders only.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { FROM_THE_USER_RULE } from "@ttasks/contracts";
import { contractWorld, type ContractWorld } from "@ttasks/service/test/contract";
import { bridgeContext, openMcp, RawMcp, textOf, unmarked } from "@ttasks/service/test/mcp-helpers";
import { TOOLS } from "@ttasks/service/mcp";
import { grantHome } from "@ttasks/service/test/ops-helpers";
import { runMain, shellWords, SHELL, type Ran } from "./cli-harness.ts";

type Json = Record<string, unknown>;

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
  await grantHome(w.home, w.path, { instance: "test-agent" });
  tools = new RawMcp(await openMcp(w.home, w.path, bridgeContext()));
  await tools.initialize();
}, LONG);

afterAll(async () => {
  tools.close();
  await w.close();
}, LONG);

/** The words of a printed command as this platform's shell reads them, without the command's name. */
function commandArgs(line: string): string[] {
  const words = shellWords(line, SHELL);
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
  `\\b(?:${TOOLS.map((t) => t.name).join("|")})(?: (?:task|target|with|skills|sections|cursor|of|for)\\b|$)`,
  "u",
);

/** A next step in a shell's line: a few words that lead to it, then the command. */
const SHELL_ACTION = /^(?:[A-Z][^:]{0,60}: )?ttasks [a-z]/u;
/** A next step in a tool's line: the tool, alone or after the words that lead to it. */
const TOOL_ACTION = new RegExp(
  `^(?:[A-Z][^:]{0,60}: |Call )?(?:${TOOLS.map((t) => t.name).join("|")})\\b`,
  "u",
);
/** The one line said otherwise as a whole: whose session the read is, with the same task. */
const SESSION = [
  /^Name (M-\d+) in the commands that act on it: this shell is not its session$/u,
  /^Pass task (M-\d+) on the calls that act on it: this connection is not its session$/u,
] as const;

/**
 * One line of each: equal, or with the same words before and after a next step that the shell
 * says as a command and the tool as a tool call. A fact lost from either side fails.
 */
function sameLine(shellLine: string, toolLine: string): void {
  if (shellLine === toolLine) return;
  const [ownShell, ownTool] = SESSION.map((rule, k) => rule.exec(k === 0 ? shellLine : toolLine));
  if (ownShell !== null && ownTool !== null) {
    expect(ownShell?.[1]).toBe(ownTool?.[1]);
    return;
  }
  let before = 0;
  while (shellLine[before] === toolLine[before]) before += 1;
  let after = 0;
  while (
    after < Math.min(shellLine.length, toolLine.length) - before &&
    shellLine.at(-1 - after) === toolLine.at(-1 - after)
  ) {
    after += 1;
  }
  const said = `shell: ${shellLine}\ntool:  ${toolLine}`;
  const shellPart = shellLine.slice(before, shellLine.length - after);
  const toolPart = toolLine.slice(before, toolLine.length - after);
  // The one sentence a shell says in its own words: it reads again by a command, then runs its own
  // command again, which sends the change with a new request ID itself.
  if (toolPart.endsWith("send the change with a new request ID")) {
    expect(shellPart, said).toMatch(/ttasks (?:show|project list)\b.*run the command again/u);
    return;
  }
  expect(shellPart, said).toMatch(SHELL_ACTION);
  expect(toolPart, said).toMatch(TOOL_ACTION);
}

/**
 * The two texts line by line, each pair as sameLine has it, and no line of the shell's own words
 * names a tool call. `extra` are lines only the shell has.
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
    sameLine(line, b[i] ?? "");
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
        FROM_THE_USER_RULE,
      ]);
    },
    LONG,
  );

  test(
    "a search walked by the call each page prints reaches every task once, with routines on its first page, in a shell and through the tools",
    async () => {
      const tasks: string[] = [];
      for (const from of [0, 20, 40]) {
        const added = (await person("task.add", {
          tasks: Array.from({ length: 20 }, (_, k) => ({
            title: `Fixture walkword ${String(from + k).padStart(2, "0")} ${"t".repeat(70)}`,
            brief: `Fixture walkword summary ${"s".repeat(90)}`,
          })),
        })) as { tasks: { ref: string }[] };
        tasks.push(...added.tasks.map((t) => t.ref));
      }
      const routines: string[] = [];
      for (let k = 0; k < 3; k += 1) {
        const made = (await person("routine.manage", {
          action: "make",
          title: `Fixture walkword routine ${String(k)}`,
          rule: "FREQ=WEEKLY;BYDAY=MO",
          tz: "UTC",
        })) as { routine: { ref: string } };
        routines.push(made.routine.ref);
      }
      const rowsOf = (text: string) =>
        unmarked(text)
          .split("\n")
          .flatMap((line) => /^(M-\d+) · (?!routine)/u.exec(line)?.[1] ?? []);
      const routinesOf = (text: string) =>
        unmarked(text)
          .split("\n")
          .flatMap((line) => /^(M-\d+) · routine/u.exec(line)?.[1] ?? []);

      const shellSeen: string[] = [];
      const shellTexts: string[] = [];
      let args: readonly string[] | undefined = [
        "find",
        "walkword",
        "--limit",
        "50",
        "--space",
        w.space,
      ];
      while (args !== undefined) {
        const ran: Ran = await runMain(args, { home: w.home, tty: true, env: { CLAUDECODE: "1" } });
        expect(ran.code, ran.stderr).toBe(0);
        shellTexts.push(ran.stdout);
        shellSeen.push(...rowsOf(ran.stdout));
        const next = /^Next page: (ttasks .+)$/mu.exec(unmarked(ran.stdout))?.[1];
        args = next === undefined ? undefined : commandArgs(next);
        expect(shellTexts.length).toBeLessThan(60);
      }

      const toolSeen: string[] = [];
      const toolTexts: string[] = [];
      let call: Record<string, unknown> | undefined = { q: "walkword", limit: 50 };
      while (call !== undefined) {
        const text = await tool("search", call);
        toolTexts.push(text);
        toolSeen.push(...rowsOf(text));
        const cursor = /^Next page: search with cursor "([^"]+)" and nothing else\.$/mu.exec(
          text,
        )?.[1];
        call = cursor === undefined ? undefined : { cursor };
        expect(toolTexts.length).toBeLessThan(60);
      }

      for (const [seen, texts] of [
        [shellSeen, shellTexts],
        [toolSeen, toolTexts],
      ] as const) {
        // The first page was cut to its budget, so the walk took more than the two pages of 50.
        expect(texts.length).toBeGreaterThan(2);
        expect([...seen].sort()).toEqual([...tasks].sort());
        expect(routinesOf(texts[0] ?? "").sort()).toEqual([...routines].sort());
        // Each page shows every row its count announces.
        for (const text of texts) {
          const [from, to] = (/^(\d+)-(\d+) of /u.exec(text) ?? []).slice(1).map(Number);
          if (from !== undefined && to !== undefined) {
            expect(rowsOf(text)).toHaveLength(to - from + 1);
          }
        }
      }
    },
    LONG,
  );

  test(
    "a task read in several sections reads on by the command it prints, with every section and the limit asked",
    async () => {
      const context = longText("Fixture long context", 400);
      const added = (await person("task.add", {
        tasks: [{ title: "Fixture long read", under: "Paper/Studio/Print", description: context }],
      })) as { tasks: { ref: string }[] };
      const ref = added.tasks[0]?.ref ?? "";
      await person("entry.add", { task: ref, kind: "note", text: "Fixture the second section." });
      const texts: string[] = [];
      let args: readonly string[] | undefined = [
        "show",
        ref,
        "--section",
        "description",
        "--section",
        "notes",
        "--log-limit",
        "1",
        "--space",
        w.space,
      ];
      while (args !== undefined) {
        const ran: Ran = await runMain(args, { home: w.home, tty: true, env: { CLAUDECODE: "1" } });
        expect(ran.code, ran.stderr).toBe(0);
        texts.push(unmarked(ran.stdout));
        const next = /^More: (ttasks show .+)$/mu.exec(texts.at(-1) ?? "")?.[1];
        if (next !== undefined) {
          expect(next).toContain("--section description --section notes --log-limit 1 ");
        }
        args = next === undefined ? undefined : commandArgs(next);
        expect(texts.length).toBeLessThan(20);
      }
      expect(texts.length).toBeGreaterThan(1);
      const all = texts.join("\n");
      expect(all).toContain("Fixture the second section.");
      // Its first and last words: a page ends inside the text, wherever its budget says.
      for (const k of [0, 399]) expect(all).toContain(`Fixture long context ${String(k)}.`);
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
      sameButNextCalls(ran.stderr, toolText);
      // The way out is a command in the space this one named, and it answers.
      const way = /List the names: (ttasks .+)$/mu.exec(ran.stderr)?.[1];
      if (way === undefined) throw new Error(ran.stderr);
      const listed = await runMain(commandArgs(way), {
        home: w.home,
        tty: true,
        env: { CLAUDECODE: "1" },
      });
      expect(listed.code, listed.stderr).toBe(0);
      expect(listed.stdout).toContain("Paper/Studio/Print");
    },
    LONG,
  );

  test(
    "what TTasks says to do next stands outside the data mark: a step's parent and the levels above",
    async () => {
      const shown = unmarked((await shell(["show", step])).stdout);
      const said = outside(shown);
      expect(said).toContain(`Read it: ttasks show ${task} --space ${w.space}`);
      expect(said.some((line) => line.startsWith("Read a level whole, nearest first: "))).toBe(
        true,
      );
      // Inside the mark stand the titles and briefs, and no command.
      const inside = shown
        .split("\n")
        .filter((line) => !said.includes(line))
        .join("\n");
      expect(inside).toContain("Subtask of");
      expect(inside).not.toContain("ttasks ");
      // A search's sources and a long description's rest: their reads stand outside too.
      const found = unmarked(
        (await shell(["find", "source:press:card", "--scope", "library"])).stdout,
      );
      expect(outside(found)).toContain(
        `Sources below: read each with ttasks read <ref> --space ${w.space}`,
      );
      const { as_of: base } = await w.aside("page.read", { target: "Paper/Studio" }, "person");
      await person("page.write", {
        action: "set",
        target: "Paper/Studio",
        description: "Fixture a long description. ".repeat(70),
        base,
      });
      const read = unmarked((await shell(["read", "Paper/Studio"])).stdout);
      expect(
        outside(read).some((line) => /^ {2}\.\.\. \(\+\d+ chars: ttasks read /u.test(line)),
      ).toBe(true);
    },
    LONG,
  );

  test(
    "a person's done says what is pending, and a finished task shows no blocker until it is reopened",
    async () => {
      const added = (await person("task.add", {
        tasks: [{ title: "Fixture wipe rollers", under: "Paper/Studio/Print" }],
      })) as { tasks: { ref: string }[] };
      const ref = added.tasks[0]?.ref ?? "";
      const { as_of: base } = await w.aside("task.get", { task: ref }, "person");
      await person("task.update", {
        task: ref,
        set: { status: "blocked", blocked_on: "Fixture paper stock" },
        base,
      });
      const own = (args: readonly string[]) =>
        runMain([...args, "--space", w.space], { home: w.home, tty: true });
      const done = await own(["done", ref]);
      expect(done.code, done.stderr).toBe(0);
      expect(done.stdout).toMatch(new RegExp(`^completed ${ref} in \\S+ · wrap-up pending`, "u"));
      const finished = await own(["show", ref]);
      expect(finished.stdout).toContain("completed · wrap-up pending");
      expect(finished.stdout).not.toContain("Blocked on");
      expect(finished.stdout).not.toContain("not its session");
      expect((await own(["reopen", ref, "--reason", "Fixture again."])).code).toBe(0);
      expect((await own(["show", ref])).stdout).toContain("Blocked on: Fixture paper stock");
    },
    LONG,
  );

  test(
    "--json holds the data as for the tools: a routine's words and a refusal's hint are not the shell's",
    async () => {
      const shown = await shell(["show", routine, "--json"]);
      const structured = (await w.aside("task.get", { task: routine }, "agent")) as Json;
      expect((JSON.parse(shown.stdout) as Json)["say"]).toBe(structured["say"]);
      expect(String(structured["say"])).toContain("update_task with repeat");
      const refused = await shell(["read", "Paper/Studio/Printx", "--json"]);
      const body = (JSON.parse(refused.stdout) as { error: { hint: string; data: Json } }).error;
      expect(body.hint).toBe("Call organize with action list for the names.");
      expect(body.data["text"]).toBeUndefined();
      // As text, the same routine names its next steps as commands in the space it was read in.
      const text = (await shell(["show", routine])).stdout;
      expect(text).toContain(
        `ttasks set ${routine} --repeat <rule> --base <as_of> --space ${w.space}`,
      );
    },
    LONG,
  );

  test(
    "a task in the Trash reads as the tool's, with the restore as a command",
    async () => {
      const added = (await person("task.add", {
        tasks: [{ title: "Fixture binned proof", under: "Paper/Studio/Print" }],
      })) as { tasks: { ref: string }[] };
      const binned = added.tasks[0]?.ref ?? "";
      const { as_of: base } = (await w.aside("task.get", { task: binned }, "person")) as Json;
      await person("task.delete", { tasks: [binned], base });
      const ran = await shell(["show", binned]);
      expect(ran.code, ran.stderr).toBe(0);
      sameButNextCalls(ran.stdout, await tool("get_task", { task: binned }));
      expect(ran.stdout).toContain(`asks: ttasks restore ${binned} --space ${w.space}`);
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
      sameButNextCalls(
        stale.stderr,
        await tool("update_task", {
          task: step,
          set: { title: "Fixture old pigments" },
          base,
          request_id: id(),
        }),
      );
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
      })) as { project: { id: string } };
      const hall = made.project.id;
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

  test(
    "a refusal names what to give in the command's words, once, and the command that helps",
    async () => {
      const show = await shell(["show"]);
      expect(show.stderr).toMatch(
        /^error unbound: Name the task, such as M-14\. Run ttasks status/u,
      );
      expect(show.stderr).not.toContain("bound to");
      expect((await shell(["delete"])).stderr).toBe(
        "error invalid_input: Name the tasks, such as M-14.\n",
      );
      expect((await shell(["restore"])).stderr).toBe(
        "error invalid_input: Name the tasks, such as M-14, or a change with --change.\n",
      );
      expect((await shell(["set", task, "priority=9"])).stderr).toContain(
        "- set.priority: From 1 to 4. 1 highest, 4 none",
      );
      // A task's reference given to read names the command that reads it, and that command works.
      const read = await shell(["read", task]);
      expect(read.stderr).toContain(`error not_found: ${task} is a task, not a page. Run `);
      const way = /Run (ttasks show .+)\.$/mu.exec(read.stderr)?.[1];
      if (way === undefined) throw new Error(read.stderr);
      const shown = await runMain(commandArgs(way), {
        home: w.home,
        tty: true,
        env: { CLAUDECODE: "1" },
      });
      expect(shown.code, shown.stderr).toBe(0);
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
      if (command === undefined) throw new Error(`no search project: ${line ?? read}`);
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
    // As printed: the space is the one each command names.
    const ran = await runMain(args, { home: w.home, tty: true, env: { CLAUDECODE: "1" } });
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
