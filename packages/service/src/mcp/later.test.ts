// What a later step builds (contracts' later.ts) is never offered: no tool, field or value on the
// list reaches what an agent is shown (the tool list the endpoint and the offline file serve, the
// instructions, the guides, docs/agents/tools.md, and what a tool answers), and every row names
// something its entry declares.
import { readFileSync } from "node:fs";
import { coreOf, defOf, findEntry, LATER, isOffered, laterIn } from "@ttasks/contracts";
import { describe, expect, test } from "vitest";
import { listSkills, servedText } from "../skills/index.ts";
import { INSTRUCTIONS } from "./instructions.ts";
import { renderResult } from "./render.ts";
import { toolEntry, TOOLS } from "./tools.ts";

const DOCS = readFileSync(new URL("../../../../docs/agents/tools.md", import.meta.url), "utf8");

const word = (name: string) => new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`, "u");

/** Every property name and enum value anywhere in a JSON Schema. */
function names(schema: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(schema)) {
    for (const item of schema as unknown[]) names(item, into);
  } else if (typeof schema === "object" && schema !== null) {
    for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
      if (key === "properties" && typeof value === "object" && value !== null) {
        for (const property of Object.keys(value)) into.add(property);
      }
      if (key === "enum" && Array.isArray(value)) {
        for (const v of value) if (typeof v === "string") into.add(v);
      }
      names(value, into);
    }
  }
  return into;
}

const toolOfEntry = (entry: string) => TOOLS.find((t) => toolEntry(t.name)?.name === entry);

/** A row's name as an agent would read it: the tool, the value, or the field. */
function nameOf(row: (typeof LATER)[number]): string {
  if ("field" in row) return row.value ?? row.field;
  return findEntry(row.entry)?.faces.mcp?.tool ?? row.entry;
}

describe("[A3.3.3.mcp.later] what a later step builds is never offered", () => {
  test("every row names an entry, and a field or a value that entry declares", () => {
    for (const row of LATER) {
      const entry = findEntry(row.entry);
      expect(entry, row.entry).toBeDefined();
      if (entry === undefined || !("field" in row)) continue;
      const field = (entry.input.shape as Record<string, Parameters<typeof coreOf>[0]>)[row.field];
      expect(field, `${row.entry}.${row.field}`).toBeDefined();
      if (field === undefined || row.value === undefined) continue;
      const entries = defOf(coreOf(field))["entries"] as Record<string, string> | undefined;
      expect(Object.values(entries ?? {}), `${row.entry}.${row.field}`).toContain(row.value);
    }
  });

  test("a whole entry has no tool, and a listed field or value is not in its tool or its answers", () => {
    for (const row of LATER) {
      const tool = toolOfEntry(row.entry);
      if (!("field" in row)) {
        expect(tool, row.entry).toBeUndefined();
        expect(isOffered(row.entry)).toBe(false);
        expect(toolEntry(findEntry(row.entry)?.faces.mcp?.tool)).toBeUndefined();
        continue;
      }
      if (tool === undefined) continue;
      const property = (tool.inputSchema["properties"] as Record<string, unknown>)[row.field] as
        { enum?: unknown[] } | undefined;
      if (row.value === undefined) expect(property, `${row.entry}.${row.field}`).toBeUndefined();
      else expect(property?.enum ?? [], `${row.entry}.${row.field}`).not.toContain(row.value);
      // Nor does the tool's text name it, nor what it answers to a call it takes.
      expect(JSON.stringify(tool), `${tool.name}: ${nameOf(row)}`).not.toMatch(word(nameOf(row)));
      for (const example of findEntry(row.entry)?.examples ?? []) {
        if (laterIn(row.entry, example.input, "agent") !== undefined) continue;
        const answer = renderResult(row.entry, example.output);
        expect(answer, `${tool.name} "${example.title}": ${nameOf(row)}`).not.toMatch(
          word(nameOf(row)),
        );
      }
    }
  });

  test("an agent's preferences tool reads and nothing else: no field of a set, whatever its words", () => {
    const tool = toolOfEntry("prefs.manage");
    const properties = (tool?.inputSchema as { properties?: Record<string, unknown> } | undefined)
      ?.properties;
    expect(Object.keys(properties ?? {}).sort()).toEqual(["action", "keys"]);
  });

  test("a name no tool offers appears nowhere an agent reads", async () => {
    // On either kind of space: a tree space's agent reads other lines.
    const sizes = [{ key: "S" }, { key: "M" }, { key: "L" }];
    const skills = (await listSkills(undefined)).skills.flatMap((skill): [string, string][] => [
      [`skill ${skill.name}`, servedText(skill, { sizes, tree: false }) ?? ""],
      [`skill ${skill.name} on a tree`, servedText(skill, { sizes, tree: true }) ?? ""],
    ]);
    const offered = new Set(TOOLS.map((t) => t.name));
    for (const tool of TOOLS) names(tool.inputSchema, offered);
    const texts: [string, string][] = [
      ["the instructions", INSTRUCTIONS],
      ...skills,
      ...TOOLS.map((t): [string, string] => [t.name, JSON.stringify(t)]),
      ["docs/agents/tools.md", DOCS],
    ];
    const absent = [...new Set(LATER.map(nameOf))].filter((name) => !offered.has(name));
    expect(absent.length).toBeGreaterThan(0);
    // The position an answer returns is no advice to pass it on: the base is one of three answers.
    for (const [where, text] of texts) expect(text, where).not.toMatch(/pass it as base/iu);
    for (const name of absent) {
      for (const [where, text] of texts) expect(text, `${where}: ${name}`).not.toMatch(word(name));
    }
  });
});
