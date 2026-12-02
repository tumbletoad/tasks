// The CLI's argument parser: generated verbs from cli-spec.json, and usage
// errors that name the option, never its value. Fixture text only.
import { describe, expect, test } from "vitest";
import { parseVerb, splitGlobals, UsageError, verbSpec, type VerbSpec } from "./args.ts";

const SECRET = "Fixture secret text";
const verb = (name: string): VerbSpec => {
  const found = verbSpec(name);
  if (found === undefined) throw new Error(`no verb ${name}`);
  return found;
};
const parse = (name: string, args: string[], stdin = "") =>
  parseVerb(verb(name), args, () => Promise.resolve(stdin));

async function usage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(UsageError);
    return (error as Error).message;
  }
  throw new Error("expected a usage error");
}

describe("[A2.3.10.cli.parse] arguments from cli-spec.json", () => {
  test("global flags anywhere, before --", () => {
    const { globals, rest } = splitGlobals([
      "add",
      "--json",
      "Title",
      "--space",
      "Mira",
      "--request-id=fixture-request-000001",
      "--timeout",
      "5",
      "-q",
      "--",
      "--json",
    ]);
    expect(globals).toMatchObject({
      json: true,
      space: "Mira",
      requestId: "fixture-request-000001",
      timeoutS: 5,
      quiet: true,
    });
    expect(rest).toEqual(["add", "Title", "--", "--json"]);
  });

  test("an item verb, flags, a short flag and a typed value", async () => {
    const { input } = await parse("add", ["Fixture title", "-p", "2", "--due", "fri", "--inbox"]);
    expect(input).toEqual({
      tasks: [{ title: "Fixture title", priority: 2, due: "fri", inbox: true }],
    });
  });

  test("key=value for the verb's object, and a repeated flag", async () => {
    const { input } = await parse("set", [
      "M-14",
      "brief=Next step",
      "priority=1",
      "--clear",
      "due",
      "--clear",
      "effort",
    ]);
    expect(input).toEqual({
      task: "M-14",
      set: { brief: "Next step", priority: 1 },
      clear: ["due", "effort"],
    });
  });

  test("[A2.3.10.cli.key] a key= the verb does not take is named, with the keys it takes", async () => {
    for (const key of ["project", "summary", "description", "Project", "area2"]) {
      const said = await usage(parse("set", ["M-14", `${key}=${SECRET}`]));
      expect(said).toMatch(
        new RegExp(`^ttasks set has no key ${key}=\\. It takes title=, brief=,`, "u"),
      );
      expect(said).toContain("under=");
      expect(said).not.toContain(SECRET);
    }
    // A name not shaped as a key is not repeated: it may be text of a task.
    const odd = await usage(parse("set", ["M-14", `${SECRET}=x`]));
    expect(odd).toMatch(/^ttasks set has no such key\. It takes title=,/u);
    expect(odd).not.toContain(SECRET);
    // A text that only looks like a key, after --, is an argument.
    expect(await usage(parse("set", ["M-14", "--", "project=Home"]))).toBe(
      "ttasks set takes no more arguments",
    );
  });

  test("two positionals, a fixed value and a text read from stdin", async () => {
    expect((await parse("log", ["M-14", "-", "--kind", "evidence"], "From stdin\n")).input).toEqual(
      {
        task: "M-14",
        text: "From stdin",
        kind: "evidence",
      },
    );
    // An optional positional before a required one is left out first.
    expect((await parse("log", ["Only text"])).input).toEqual({ text: "Only text" });
    expect((await parse("note", ["M-14", "Fixture note"])).input).toEqual({
      task: "M-14",
      text: "Fixture note",
      kind: "note",
    });
    // A note is dated when it is written: only a log entry takes --at.
    expect((await parse("log", ["M-14", "Old work", "--at", "2026-01-02"])).input).toMatchObject({
      at: "2026-01-02",
    });
    expect(await usage(parse("note", ["M-14", "Fixture note", "--at", "2026-01-02"]))).toBe(
      "ttasks note has no option --at",
    );
    const sections = await parse("show", ["M-14", "--section", "log", "--section", "history"]);
    expect(sections.input).toEqual({ task: "M-14", sections: ["log", "history"] });
  });

  test("a last positional that repeats takes every argument left: ttasks delete M-14 M-15", async () => {
    expect((await parse("delete", ["M-14", "M-15", "--reason", "Duplicates"])).input).toEqual({
      tasks: ["M-14", "M-15"],
      reason: "Duplicates",
    });
    expect((await parse("restore", ["M-14"])).input).toEqual({ tasks: ["M-14"], restore: true });
    expect((await parse("restore", ["--change", "op_1"])).input).toEqual({
      change: "op_1",
      restore: true,
    });
    // A verb without one still refuses an argument too many.
    expect(await usage(parse("reopen", ["M-14", "M-15"]))).toBe(
      "ttasks reopen takes no more arguments",
    );
  });

  test("[A3.3.4.prefs.set] ttasks prefs set takes a key and its value or --reset; get and describe take a key to read", async () => {
    expect((await parse("prefs", ["set", "tasks.effort_scale", "XS,S,M,L,XL"])).input).toEqual({
      action: "set",
      set: [{ key: "tasks.effort_scale", value: "XS,S,M,L,XL" }],
    });
    expect((await parse("prefs", ["set", "tasks.effort_scale", "--reset"])).input).toEqual({
      action: "set",
      set: [{ key: "tasks.effort_scale", reset: true }],
    });
    expect((await parse("prefs", ["get"])).input).toEqual({ action: "get" });
    expect((await parse("prefs", ["get", "tasks.statuses"])).input).toEqual({
      action: "get",
      keys: ["tasks.statuses"],
    });
    expect((await parse("prefs", ["describe", "tasks.*"])).input).toEqual({
      action: "describe",
      keys: ["tasks.*"],
    });
    expect((await parse("prefs", ["get", "--keys", "tasks.*"])).input).toEqual({
      action: "get",
      keys: ["tasks.*"],
    });
  });

  test("--input's JSON is the base, and arguments set fields over it", async () => {
    const { input } = await parseVerb(verb("set"), ["brief=Override"], () => Promise.resolve(""), {
      task: "M-1",
      set: { brief: "Base", priority: 3 },
    });
    expect(input).toEqual({ task: "M-1", set: { brief: "Override", priority: 3 } });
  });

  test("usage errors name the option or the verb, never a value", async () => {
    const messages = [
      await usage(parse("add", ["Title", "-p", SECRET])),
      await usage(parse("add", ["Title", `--${SECRET}`])),
      await usage(parse("add", ["Title", "--mode", SECRET])),
      await usage(parse("add", ["Title", SECRET])),
      await usage(parse("add", [])),
      await usage(parse("set", ["M-1", `priority=${SECRET}`])),
    ];
    for (const message of messages) expect(message).not.toContain("secret");
    expect(messages[0]).toBe("--priority takes a whole number");
    expect(messages[1]).toBe("ttasks add has no such option");
    expect(messages[4]).toBe("ttasks add needs <title>");
    expect(() => splitGlobals(["--request-id", SECRET])).toThrow(/^--request-id takes/);
    expect(() => splitGlobals(["--timeout", SECRET])).toThrow(
      "--timeout takes a whole number of seconds",
    );
  });
});
