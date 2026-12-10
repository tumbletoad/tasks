// A write's answer in an agent's shell is the tool's answer for the same write: the tester's writes
// run through `ttasks` in one space and through the tools in a second space seeded the same way,
// so each answer is compared with the other's line by line, IDs and positions aside, its next
// steps as commands that work as printed. The CLI in this process and the tools over an mcp mode
// connection, against one service each; fixture text and temporary folders only.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { contractWorld, type ContractWorld } from "@ttasks/service/test/contract";
import { bridgeContext, openMcp, RawMcp, textOf, unmarked } from "@ttasks/service/test/mcp-helpers";
import { TOOLS } from "@ttasks/service/mcp";
import { grantHome } from "@ttasks/service/test/ops-helpers";
import { runMain, shellWords, SHELL, type Ran } from "./cli-harness.ts";

type Json = Record<string, unknown>;
type World = ContractWorld & { root: string };

const LONG = 240_000;
const id = (): string => randomBytes(16).toString("base64url");

let shellWorld: World;
let toolWorld: World;
let tools: RawMcp;

const person = (w: World, entry: string, input: Json) =>
  w.aside(entry, { ...input, request_id: id() }, "person");

/** The same space in both worlds: projects, a person's instruction, a task with a step, a page. */
async function seed(w: World): Promise<void> {
  for (const path of ["Paper", "Paper/Studio", "Paper/Studio/Print", "Shelf"]) {
    await person(w, "group.manage", { action: "create", path });
  }
  const { as_of: base } = await w.aside("page.read", { target: "Paper" }, "person");
  await person(w, "node.instruct", { target: "Paper", text: "Fixture check the margin.", base });
  await person(w, "task.add", {
    tasks: [{ title: "Fixture check pigments", under: "Paper/Studio/Print" }],
  });
  await person(w, "task.add", { tasks: [{ title: "Fixture sample pigments", under: "M-1" }] });
  await person(w, "page.write", {
    action: "create",
    on: "Paper/Studio/Print",
    title: "Fixture ink chart",
    brief: "Fixture inks by paper",
    body: "Fixture use two measures.",
  });
}

beforeAll(async () => {
  [shellWorld, toolWorld] = await Promise.all([
    contractWorld("svcwrite-shell"),
    contractWorld("svcwrite-tool"),
  ]);
  await seed(shellWorld);
  await seed(toolWorld);
  await grantHome(toolWorld.home, toolWorld.path, {
    instance: "test-agent",
    space: toolWorld.space,
  });
  tools = new RawMcp(
    await openMcp(toolWorld.home, toolWorld.path, bridgeContext({ space: toolWorld.space })),
  );
  await tools.initialize();
}, LONG);

afterAll(async () => {
  tools.close();
  await Promise.all([shellWorld.close(), toolWorld.close()]);
}, LONG);

/** An agent's shell in the shell world's space. */
const shell = (args: readonly string[], stdin?: string): Promise<Ran> =>
  runMain([...args, "--space", shellWorld.space], {
    home: shellWorld.home,
    tty: true,
    env: { CLAUDECODE: "1" },
    ...(stdin === undefined ? {} : { stdin }),
  });

async function tool(name: string, args: Json): Promise<string> {
  const reply = await tools.request("tools/call", { name, arguments: args });
  return textOf(JSON.parse(reply.result ?? "{}"));
}

/** The tool world's position now: the base an agent with the tools sends. */
const baseOf = async (task: string): Promise<string> =>
  String((await toolWorld.aside("task.get", { task }, "agent"))["as_of"]);

/** What differs between two spaces seeded alike: their IDs, positions and version numbers. */
const alike = (text: string): string =>
  unmarked(text)
    .replace(/\b(?:sp|p|s|t|op|ac|se|la)_[0-9a-z]{26}\b/gu, "ID")
    .replace(/\b\d+\.\d+\.[0-9a-z]{8}\b/gu, "AS_OF")
    .replace(/\(v\d+\)/gu, "(vN)");

/** The one sentence a shell says in its own words: a command sends a change again itself. */
const RETRY = ["run the command again", "send the change with a new request ID"] as const;

const SHELL_ACTION = /^(?:[:,] |[A-Z][^:]{0,80}: )?ttasks [a-z]/u;
/** Where the tool's line leaves the call to its fields, the shell's may add the command. */
const TOOL_LEFT = /^\.?$/u;
const TOOL_ACTION = new RegExp(
  `^(?:[A-Z][^:]{0,80}: |Call | with )?(?:${TOOLS.map((t) => t.name).join("|")})\\b`,
  "u",
);

/**
 * One line of each: equal, or with the same words before and after a next step that the shell
 * says as a command and the tool as a tool call.
 */
function sameLine(shellLine: string, toolLine: string): void {
  if (shellLine === toolLine) return;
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
  if (toolPart.endsWith(RETRY[1])) {
    // The shell reads again by a command, then runs its own command again.
    expect(shellPart, said).toMatch(/ttasks (?:show|project list)\b.*run the command again/u);
    return;
  }
  expect(shellPart, said).toMatch(SHELL_ACTION);
  if (!TOOL_LEFT.test(toolPart)) expect(toolPart, said).toMatch(TOOL_ACTION);
}

function same(shellText: string, toolText: string): void {
  // A command names the space it was given, which the tools' answer has no word for.
  const a = alike(shellText)
    .replace(/ in ID(?=[ ·(]|$)/gmu, "")
    .trimEnd()
    .split("\n");
  const b = alike(toolText).trimEnd().split("\n");
  expect(a.length, `${a.join("\n")}\n----\n${b.join("\n")}`).toBe(b.length);
  a.forEach((line, i) => {
    sameLine(line, b[i] ?? "");
  });
}

/** The words of a printed command as this platform's shell reads them, after `ttasks`. */
function commandArgs(line: string): string[] {
  const words = shellWords(line, SHELL);
  expect(words[0]).toBe("ttasks");
  return words.slice(1);
}

/** Every command a text prints that names no placeholder, as it is printed: each one answers. */
async function runPrinted(text: string): Promise<void> {
  const found = [...unmarked(text).matchAll(/ttasks [a-z][^\n]*?--space \S+/gu)]
    .map((m) => m[0])
    // A command that names a placeholder, or reads its input from stdin, is run by its own test.
    .filter((line) => !/<[a-z]/u.test(line) && !line.includes("--input"));
  for (const line of found) {
    const ran = await runMain(commandArgs(line), {
      home: shellWorld.home,
      tty: true,
      env: { CLAUDECODE: "1" },
    });
    expect(ran.code, `${line}\n${ran.stderr}`).toBe(0);
  }
}

describe("[A3.cli.service-text] a write's answer is the tool's, its next steps as commands", () => {
  test(
    "the tester's writes: add, set, log, note, done with its library, reopen, delete and restore, a page, a project",
    async () => {
      // An agent's set names the base of its own read: the read just before it.
      const based = async (ref: string, args: readonly string[]) => [
        ...args,
        "--base",
        /· as_of (\S+)/u.exec((await shell(["show", ref])).stdout)?.[1] ?? "",
      ];
      type Step = [
        readonly string[] | (() => Promise<readonly string[]>),
        string | undefined,
        () => Promise<string>,
      ];
      const steps: Step[] = [
        [
          ["add", "Fixture proof sheet", "--under", "Paper/Studio/Print"],
          undefined,
          () =>
            tool("add_tasks", {
              tasks: [{ title: "Fixture proof sheet", under: "Paper/Studio/Print" }],
              request_id: id(),
            }),
        ],
        [
          () => based("M-1", ["set", "M-1", "status=blocked", "blocked_on=Fixture paper stock"]),
          undefined,
          async () =>
            tool("update_task", {
              task: "M-1",
              set: { status: "blocked", blocked_on: "Fixture paper stock" },
              base: await baseOf("M-1"),
              request_id: id(),
            }),
        ],
        ...(["progress", "decision", "question"] as const).map((kind): Step => [
          ["log", "M-1", `Fixture ${kind} entry.`, "--kind", kind],
          undefined,
          () =>
            tool("add_entry", {
              task: "M-1",
              kind,
              text: `Fixture ${kind} entry.`,
              request_id: id(),
            }),
        ]),
        [
          ["note", "M-1", "Fixture a note for the user."],
          undefined,
          () =>
            tool("add_entry", {
              task: "M-1",
              kind: "note",
              text: "Fixture a note for the user.",
              request_id: id(),
            }),
        ],
        [
          ["done", "M-2", "--outcome", "Fixture sampled."],
          undefined,
          async () =>
            tool("complete_task", {
              task: "M-2",
              outcome: "Fixture sampled.",
              base: await baseOf("M-2"),
              request_id: id(),
            }),
        ],
        [
          ["done", "M-1", "--input", "-"],
          JSON.stringify({ outcome: "Fixture checked.", library: ["M-3"] }),
          async () =>
            tool("complete_task", {
              task: "M-1",
              outcome: "Fixture checked.",
              library: ["M-3"],
              base: await baseOf("M-1"),
              request_id: id(),
            }),
        ],
        [
          ["reopen", "M-1", "--reason", "Fixture one more pass."],
          undefined,
          async () =>
            tool("reopen_task", {
              task: "M-1",
              reason: "Fixture one more pass.",
              base: await baseOf("M-1"),
              request_id: id(),
            }),
        ],
        [
          ["delete", "M-4"],
          undefined,
          async () =>
            tool("delete_tasks", { tasks: ["M-4"], base: await baseOf("M-4"), request_id: id() }),
        ],
        [
          ["restore", "M-4"],
          undefined,
          async () =>
            tool("delete_tasks", {
              tasks: ["M-4"],
              restore: true,
              base: String((await toolWorld.aside("task.get", { task: "M-4" }, "person"))["as_of"]),
              request_id: id(),
            }),
        ],
        [
          [
            "page",
            "create",
            "--on",
            "Paper/Studio/Print",
            "--title",
            "Fixture swatches",
            "--brief",
            "Fixture what each swatch is",
            "--body",
            "Fixture two swatches.",
            "--why",
            "Fixture keep it.",
          ],
          undefined,
          () =>
            tool("write_page", {
              action: "create",
              on: "Paper/Studio/Print",
              title: "Fixture swatches",
              brief: "Fixture what each swatch is",
              body: "Fixture two swatches.",
              why: "Fixture keep it.",
              request_id: id(),
            }),
        ],
        [
          ["project", "create", "Shelf/Fixture drawer"],
          undefined,
          () =>
            tool("organize", { action: "create", path: "Shelf/Fixture drawer", request_id: id() }),
        ],
      ];
      for (const [given, stdin, call] of steps) {
        const args = typeof given === "function" ? await given() : given;
        const ran = await shell(args, stdin);
        expect(ran.code, `${args.join(" ")}\n${ran.stderr}`).toBe(0);
        same(ran.stdout, await call());
        await runPrinted(ran.stdout);
      }
    },
    LONG,
  );

  test(
    "a finish without a library tells a shell how to give one, and the command's help shows it",
    async () => {
      const added = await shell(["add", "Fixture quick check", "--json"]);
      const ref = (JSON.parse(added.stdout) as { tasks: { ref: string }[] }).tasks[0]?.ref ?? "";
      const done = await shell(["done", ref, "--outcome", "Fixture checked."]);
      expect(done.code, done.stderr).toBe(0);
      expect(done.stdout).toMatch(
        new RegExp(`Next time give library: .*ttasks done ${ref} --input '?-'?`, "u"),
      );
      // --json holds the data as the tools have it: the warning in the tools' words.
      const again = await shell(["add", "Fixture second check", "--json"]);
      const other = (JSON.parse(again.stdout) as { tasks: { ref: string }[] }).tasks[0]?.ref ?? "";
      const json = await shell(["done", other, "--outcome", "Fixture checked.", "--json"]);
      expect((JSON.parse(json.stdout) as { warnings: string[] }).warnings).toEqual([
        'Next time give library: the pages you updated, or "nothing reusable".',
      ]);
      const skill = await shell(["status", "--skill", "working-a-task", "--json"]);
      const asked = (JSON.parse(skill.stdout) as { asked: { text: string }[] }).asked;
      expect(asked[0]?.text).toContain("request_id");
      const help = await runMain(["help", "done"], { home: shellWorld.home });
      expect(help.stdout).toContain('"library": "nothing reusable"');
      expect(help.stdout).toContain("ttasks done <task> --input -");
    },
    LONG,
  );

  test(
    "a refused write and a stale one: the tool's refusal, its way out a command, and no request ID to send again",
    async () => {
      const refused = await shell(["set", "M-1", "under=Paper/Studio/Printx"]);
      expect(refused.code).not.toBe(0);
      same(
        refused.stderr,
        await tool("update_task", {
          task: "M-1",
          set: { under: "Paper/Studio/Printx" },
          base: await baseOf("M-1"),
          request_id: id(),
        }),
      );
      // A stale base in each world: the person changed the title since.
      const stale = async (w: World) => {
        const { as_of: base } = await w.aside("task.get", { task: "M-1" }, "person");
        await person(w, "task.update", {
          task: "M-1",
          set: { title: "Fixture fresh title" },
          base,
        });
        return String(base);
      };
      const shellBase = await stale(shellWorld);
      const toolBase = await stale(toolWorld);
      const ran = await shell(
        ["set", "--input", "-"],
        JSON.stringify({ task: "M-1", set: { title: "Fixture old title" }, base: shellBase }),
      );
      expect(ran.code).not.toBe(0);
      const toolText = await tool("update_task", {
        task: "M-1",
        set: { title: "Fixture old title" },
        base: toolBase,
        request_id: id(),
      });
      expect(ran.stderr).toContain("run the command again");
      expect(ran.stderr).not.toContain("request ID");
      expect(toolText).toContain("send the change with a new request ID");
      // In --json the hint is the tools' words, as on main.
      const json = await shell(
        ["set", "--input", "-", "--json"],
        JSON.stringify({ task: "M-1", set: { title: "Fixture old title" }, base: shellBase }),
      );
      expect((JSON.parse(json.stdout) as { error: { hint: string } }).error.hint).toBe(
        "Read the task again. If the newer value contradicts your change, keep it; else send the change with a new request ID.",
      );
      const shellLines = alike(ran.stderr).trimEnd().split("\n");
      const toolLines = alike(toolText).trimEnd().split("\n");
      expect(shellLines.slice(1)).toEqual(toolLines.slice(1));
    },
    LONG,
  );

  test(
    "a skill read in a shell names commands, never the tools or a request ID",
    async () => {
      for (const skill of [
        "working-a-task",
        "organizing",
        "writing-tasks",
        "keeping-the-library",
      ]) {
        const ran = await shell(["status", "--skill", skill]);
        expect(ran.code, ran.stderr).toBe(0);
        const ttasksPart = ran.stdout.split("\n\n")[1] ?? "";
        expect(ttasksPart).toContain("ttasks ");
        expect(ttasksPart).not.toMatch(
          /request_id|\b(?:get_task|update_task|add_tasks|add_entry|complete_task|write_page)\b|organize action/u,
        );
      }
    },
    LONG,
  );

  test(
    "a stale write's way on reads the task by a command that runs, and says what a base in --input must be",
    async () => {
      const { as_of: base } = await shellWorld.aside("task.get", { task: "M-1" }, "person");
      await person(shellWorld, "task.update", {
        task: "M-1",
        set: { brief: "Fixture new" },
        base,
      });
      const ran = await shell(
        ["set", "--input", "-"],
        JSON.stringify({ task: "M-1", set: { brief: "Fixture old" }, base }),
      );
      expect(ran.code).toBe(4);
      expect(ran.stderr).toContain("run the command again with that read's as_of as its base");
      const read = /Read it again: (ttasks show \S+ --space \S+)\./u.exec(ran.stderr)?.[1];
      if (read === undefined) throw new Error(ran.stderr);
      const shown = await runMain(commandArgs(read), {
        home: shellWorld.home,
        tty: true,
        env: { CLAUDECODE: "1" },
      });
      expect(shown.code, shown.stderr).toBe(0);
      // With the base that read gives, the same change goes through.
      const fresh = /· as_of (\S+)/u.exec(shown.stdout)?.[1] ?? "";
      const again = await shell(
        ["set", "--input", "-"],
        JSON.stringify({ task: "M-1", set: { brief: "Fixture old" }, base: fresh }),
      );
      expect(again.code, again.stderr).toBe(0);
    },
    LONG,
  );

  test(
    "a finish replayed in the other mode: --json holds the stored words, the text the shell's",
    async () => {
      const finish = async (json: boolean, ref: string, request: string) =>
        shell([
          "done",
          ref,
          "--outcome",
          "Fixture done.",
          "--request-id",
          request,
          ...(json ? ["--json"] : []),
        ]);
      const two = (await shell(["add", "Fixture replay one", "--json"])).stdout;
      const three = (await shell(["add", "Fixture replay two", "--json"])).stdout;
      const [one, other] = [two, three].map(
        (out) => (JSON.parse(out) as { tasks: { ref: string }[] }).tasks[0]?.ref ?? "",
      );
      const stored = 'Next time give library: the pages you updated, or "nothing reusable".';
      // Text first, then the same request as --json.
      const textFirst = id();
      expect((await finish(false, one ?? "", textFirst)).stdout).toContain("ttasks done");
      const replay = JSON.parse((await finish(true, one ?? "", textFirst)).stdout) as Json;
      expect(replay["replayed"]).toBe(true);
      expect(replay["warnings"]).toEqual([stored]);
      // --json first, then the same request as text.
      const jsonFirst = id();
      const first = JSON.parse((await finish(true, other ?? "", jsonFirst)).stdout) as Json;
      expect(first["warnings"]).toEqual([stored]);
      const text = (await finish(false, other ?? "", jsonFirst)).stdout;
      expect(text).toContain("(replayed)");
      expect(text).toMatch(/ttasks done M-\d+ --input '?-'?/u);
    },
    LONG,
  );

  test(
    "a source refused the Trash names three ways to take it off, each a command that runs",
    async () => {
      const added = (await person(shellWorld, "task.add", {
        tasks: [
          {
            title: "Fixture keyed source",
            under: "Paper/Studio/Print",
            sources: [{ kind: "doc", key: "review:card", title: "Fixture card" }],
          },
        ],
      })) as { tasks: { ref: string }[] };
      const holder = added.tasks[0]?.ref ?? "";
      const found = (await shellWorld.aside(
        "task.search",
        { q: "source:review:card", scope: "library" },
        "person",
      )) as { sources?: { ref: string }[] };
      const source = found.sources?.[0]?.ref ?? "";
      const refused = await shell(["page", "trash", source, "--why", "Fixture tidy"]);
      expect(refused.code).toBe(2);
      const ways = [...unmarked(refused.stderr).matchAll(/ttasks [^,]*?--space [0-9a-z_]+/gu)].map(
        (m) => m[0],
      );
      expect(ways).toHaveLength(3);
      const base = /· as_of (\S+)/u.exec((await shell(["show", holder])).stdout)?.[1] ?? "";
      const fill = (line: string) =>
        line
          .replace("<as_of>", base)
          .replace("<task>", holder)
          .replace("<project>", "Paper/Studio/Print")
          .replace("<why>", "Fixture-tidy");
      // Each is a command the command line reads whole, and none is a usage error.
      const codes: number[] = [];
      for (const line of ways) {
        const ran = await runMain(commandArgs(fill(line)), {
          home: shellWorld.home,
          tty: true,
          env: { CLAUDECODE: "1" },
        });
        expect(ran.code, `${line}\n${ran.stderr}`).not.toBe(2);
        codes.push(ran.code ?? -1);
      }
      // Taking it off its task works as printed.
      expect(codes[0]).toBe(0);
    },
    LONG,
  );

  test(
    "an agent's set in a shell takes the base of its read: a person's edit since is never replaced unseen",
    async () => {
      const added = await shell(["add", "Fixture empty rack", "--brief", "Fixture rack is empty."]);
      const ref = /^added (M-\d+)/u.exec(added.stdout)?.[1] ?? "";
      const read = await shell(["show", ref]);
      const base = /· as_of (\S+)/u.exec(read.stdout)?.[1] ?? "";
      expect(read.stdout).toContain("Fixture rack is empty.");
      // The person rewrites the brief after the agent's read.
      const { as_of: now } = await shellWorld.aside("task.get", { task: ref }, "person");
      await person(shellWorld, "task.update", {
        task: ref,
        set: { brief: "Fixture person moved the swatches." },
        base: now,
      });
      // Without a base the shell is refused in the tools' words, and told the read that gives one.
      const plain = await shell(["set", ref, "brief=Fixture try the dry rack."]);
      expect(plain.code, plain.stdout).toBe(4);
      const toolText = await tool("update_task", {
        task: "M-1",
        set: { brief: "Fixture try the dry rack." },
        request_id: id(),
      });
      const said = (text: string) => /^error conflict: [^.]*\./u.exec(text)?.[0];
      expect(said(plain.stderr)).toBe(said(toolText));
      expect(plain.stderr).toContain(`Read it: ttasks show ${ref} --space ${shellWorld.space}.`);
      // With the base of the earlier read: refused, the person's words shown.
      const stale = await shell(["set", ref, "brief=Fixture try the dry rack.", "--base", base]);
      expect(stale.code).toBe(4);
      expect(stale.stderr).toContain("Fixture person moved the swatches.");
      expect(stale.stderr).toContain(
        "If the newer value contradicts your change, keep it; else run the command again",
      );
      // With the base of a fresh read: changed.
      const again = await shell(["show", ref]);
      const fresh = /· as_of (\S+)/u.exec(again.stdout)?.[1] ?? "";
      const changed = await shell(["set", ref, "brief=Fixture try the dry rack.", "--base", fresh]);
      expect(changed.code, changed.stderr).toBe(0);
      // A person's terminal reads the base itself: there the person decides.
      const own = await runMain(
        ["set", ref, "brief=Fixture the person's own.", "--space", shellWorld.space],
        {
          home: shellWorld.home,
          tty: true,
        },
      );
      expect(own.code, own.stderr).toBe(0);
      const after = await shellWorld.aside("task.get", { task: ref }, "person");
      expect(JSON.stringify(after)).toContain("Fixture the person's own.");
    },
    LONG,
  );

  test(
    "a skill's base is the read that showed the field, in the shell as in the tools, never another change's receipt, and after a conflict the newer value stands",
    async () => {
      const said = async (args: readonly string[]) => (await shell(args)).stdout;
      const toolSkill = await tool("status", { skills: ["working-a-task"] });
      const shellSkill = await said(["status", "--skill", "working-a-task"]);
      // The tools say where a base comes from in the base field; a shell has only the skill.
      expect(toolSkill).toContain("update_task with base.");
      const update = TOOLS.find((t) => t.name === "update_task");
      const base =
        (update?.inputSchema.properties as Record<string, { description?: string }>)["base"]
          ?.description ?? "";
      // Each names all three: the read that showed the field, the add that made the task, and the
      // reader's own write of that field.
      for (const text of [base, shellSkill]) {
        expect(text).toMatch(/\bread\b[^.]*\bfield\b/u);
        expect(text).toMatch(/\badd\b/u);
        expect(text).toMatch(/\byour (?:own )?write\b/u);
      }
      for (const text of [toolSkill, shellSkill]) {
        expect(text).not.toContain("last change of it");
        // After a conflict the person's newer value stands where it contradicts the change.
        expect(text).toContain(
          "On a conflict, read the task again. If the newer value contradicts your change, keep it; else",
        );
      }
    },
    LONG,
  );

  test(
    "an agent's rename of a project in a shell takes the base of its list: a person's new name is never replaced unseen",
    async () => {
      const made = (await person(shellWorld, "group.manage", {
        action: "create",
        path: "Fixture bench",
      })) as { project: { id: string } };
      const bench = made.project.id;
      const listed = await shell(["project", "list"]);
      const base = /as_of (\S+)/u.exec(listed.stdout)?.[1] ?? "";
      // The list shows each project's ID beside its path, and the skill renames by it.
      expect(listed.stdout).toContain(`Fixture bench (0, id ${bench})`);
      const skill = (await shell(["status", "--skill", "organizing"])).stdout;
      expect(skill).toContain("Across reads, give a project by its ID: a rename changes paths.");
      expect(skill).toContain(
        `ttasks project rename <project-id> <to> --base <as_of> --space ${shellWorld.space}`,
      );
      const { as_of: now } = await shellWorld.aside("group.manage", { action: "list" }, "person");
      await person(shellWorld, "group.manage", {
        action: "rename",
        path: bench,
        to: "Fixture bench person",
        base: now,
      });
      // Without a base: refused, with the list that gives one.
      const plain = await shell(["project", "rename", bench, "Fixture bench agent"]);
      expect(plain.code, plain.stdout).not.toBe(0);
      expect(plain.stderr).toContain(
        `List the projects: ttasks project list --space ${shellWorld.space}`,
      );
      // With the earlier list's base: refused, the person's name shown.
      const stale = await shell([
        "project",
        "rename",
        bench,
        "Fixture bench agent",
        "--base",
        base,
      ]);
      expect(stale.code, stale.stderr).toBe(4);
      expect(stale.stderr).toContain("Fixture bench person");
      expect(stale.stderr).toContain(
        "If the newer value contradicts your change, keep it; else run the command again",
      );
      // A folder's replacement and its clearing take the base too.
      const folder = await shell(["project", "clear_folder", bench]);
      expect(folder.code).not.toBe(0);
      expect(folder.stderr).toContain("--base");
      // With a fresh list's base: renamed.
      const fresh = /as_of (\S+)/u.exec((await shell(["project", "list"])).stdout)?.[1] ?? "";
      const renamed = await shell([
        "project",
        "rename",
        bench,
        "Fixture bench agent",
        "--base",
        fresh,
      ]);
      expect(renamed.code, renamed.stderr).toBe(0);
    },
    LONG,
  );

  test("a page made in an unbound shell without --on is told both places, and one made says where it lies", async () => {
    const page = [
      "--title",
      "Fixture drying",
      "--brief",
      "Fixture times",
      "--body",
      "Fixture an hour.",
    ];
    const why = ["--why", "Fixture for the next print."];
    const unplaced = await shell(["page", "create", ...page, ...why]);
    expect(unplaced.code, unplaced.stdout).not.toBe(0);
    expect(unplaced.stderr).toContain(
      "Run it again with --on <project> for what other tasks reuse, or --on <task> for that task's own page.",
    );
    const reused = await shell(["page", "create", "--on", "Paper/Studio/Print", ...page, ...why]);
    expect(reused.code, reused.stderr).toBe(0);
    expect(reused.stdout).toMatch(/^created M-\d+ on project p_[0-9a-z]{26} · as_of /u);
    const own = await shell(["page", "create", "--on", "M-1", ...page, ...why]);
    expect(own.stdout).toMatch(/^created M-\d+ on task M-1 · as_of /u);
  });

  test("a task's description is replaced, cleared and added to as the writing skill teaches", async () => {
    const skill = (await shell(["status", "--skill", "writing-tasks"])).stdout;
    expect(skill).toContain('{"description": {"mode": "replace", "text": "<text>"}}');
    expect(skill).toContain("empties one of brief, priority, effort, due, blocked_on");
    const context = async () => {
      const read = await shell(["show", "M-1", "--section", "description", "--json"]);
      const got = JSON.parse(read.stdout) as { as_of: string; sections: { description?: string } };
      return { base: got.as_of, text: got.sections.description ?? "" };
    };
    const send = async (mode: string, text: string, base?: string) => {
      const ran = await shell(
        ["set", "M-1", "--input", "-", ...(base === undefined ? [] : ["--base", base])],
        JSON.stringify({ description: { mode, text } }),
      );
      expect(ran.code, ran.stderr).toBe(0);
    };
    await send("replace", "Fixture use numbered labels.", (await context()).base);
    expect((await context()).text).toBe("Fixture use numbered labels.");
    await send("replace", "", (await context()).base);
    expect((await context()).text).toBe("");
    await send("append", "Fixture dry flat.");
    expect((await context()).text).toContain("Fixture dry flat.");
  });

  test("one task added says so first, in the space the command named", async () => {
    const ran = await shell(["add", "Fixture plain add"]);
    expect(ran.code, ran.stderr).toBe(0);
    expect(ran.stdout).toMatch(new RegExp(`^added M-\\d+ in ${shellWorld.space} · as_of `, "u"));
    const noted = await shell(["note", "M-1", "Fixture a note."]);
    expect(noted.stdout).toMatch(new RegExp(`^noted n\\d+ on M-1 in ${shellWorld.space}`, "u"));
  });
});
