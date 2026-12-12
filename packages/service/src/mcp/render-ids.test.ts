// A project an answer names by its ID is one the agent can recognise: the same answer gives its
// path inside the data block, on a line of its own, or, where no path names it alone, says outside
// the block that calls take its ID. Its name never stands outside the block.
import { findEntry, PLACE_MAX, registry, resultTokens } from "@ttasks/contracts";
import { describe, expect, test } from "vitest";
import { renderResult } from "./render.ts";
import { DATA_WORD, closeMarker, openMarker } from "./text.ts";

const PROJECT_ID = /\bp_[0-9a-z]{26}\b/gu;

/** The examples' projects, by their paths. */
const PATHS: Readonly<Record<string, string>> = {
  p_4c8g2k6n0r4v8z2d6h0m4q8t2x: "Client work",
  p_6e0j4n8s2w6a0e4j8n2s6w0b4f: "Client work/Lumen Health",
  p_9m3q7w1y5c9g3k7p1t5x9b3f7k: "Client work/Northwind Clinic",
};

/** The projects' own names, each a level of a path above. */
const NAMES = ["Client work", "Lumen Health", "Northwind Clinic"];

/** The text inside the data blocks, and outside them, line by line. */
function split(text: string): { inside: string[]; outside: string[] } {
  const marker = new RegExp(`<<${DATA_WORD} ([0-9A-Z]{4,8}): `, "u").exec(text)?.[1];
  if (marker === undefined) return { inside: [], outside: text.split("\n") };
  const inside: string[] = [];
  const outside: string[] = [];
  let open = false;
  for (const line of text.split("\n")) {
    if (line === openMarker(marker)) open = true;
    else if (line === closeMarker(marker)) open = false;
    else (open ? inside : outside).push(line);
  }
  return { inside, outside };
}

/**
 * Whether a line names exactly `path`: `On: …`, `Project: …`, `Session on: …`, a level's head, or
 * a project's row with its ID.
 */
const names = (line: string, path: string): boolean => {
  const value = /^\s*(?:On|Project|Session on): (.*)$/u.exec(line)?.[1];
  const start = line.trimStart();
  return value === path || start.startsWith(`Project ${path}: `) || start.startsWith(`${path} (`);
};

const KNOWN = new Set(Object.values(PATHS));

const isProjectPath = (key: string, value: unknown): boolean =>
  key === "path" && typeof value === "string" && KNOWN.has(value);

/** The example output without its projects' paths, as where no path names a project alone. */
function pathless(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(pathless);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([k, v]) => (isProjectPath(k, v) ? [] : [[k, pathless(v)]])),
  );
}

const hasPath = (value: unknown): boolean =>
  JSON.stringify(pathless(value)) !== JSON.stringify(value);

/** What is wrong in one rendered answer: an ID without its path, or a name outside the block. */
function problems(text: string, where: string, pathKnown: boolean): string[] {
  const { inside, outside } = split(text);
  const found: string[] = [];
  for (const id of new Set(outside.join("\n").match(PROJECT_ID) ?? [])) {
    const path = PATHS[id] ?? `no path known for ${id}`;
    const byId = outside.some((line) => line.startsWith(`No path names ${id} alone`));
    const named = inside.some((line) => names(line, path));
    if (pathKnown ? !named : !byId) found.push(`${where}: ${id}`);
  }
  for (const name of NAMES) {
    if (outside.some((line) => line.includes(name))) found.push(`${where}: "${name}" outside`);
  }
  return found;
}

describe("[A3.tools.project-named] a project's ID in an answer comes with its path", () => {
  // A command only the person gives answers the person, who named the project.
  const entries = registry.filter((one) => one.actors !== "user");

  test("every example answer names each project's path on its own line inside the data block", () => {
    const found: string[] = [];
    let checked = 0;
    for (const entry of entries) {
      entry.examples.forEach((example, i) => {
        const text = renderResult(entry.name, example.output);
        checked += new Set(split(text).outside.join("\n").match(PROJECT_ID) ?? []).size;
        found.push(...problems(text, `${entry.name} example ${String(i)}`, true));
      });
    }
    expect(found).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(8);
  });

  test("where no path names a project alone, the answer says outside the block that calls take its ID", () => {
    const found: string[] = [];
    let checked = 0;
    for (const entry of entries) {
      entry.examples.forEach((example, i) => {
        // Only a path an answer may leave out: one that every project has stays.
        if (!hasPath(example.output) || !entry.output.safeParse(pathless(example.output)).success) {
          return;
        }
        checked += 1;
        const text = renderResult(entry.name, pathless(example.output));
        found.push(...problems(text, `${entry.name} example ${String(i)}, no path`, false));
      });
    }
    expect(found).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(6);
  });

  test("add_entry's answer holds the whole ID and the longest path a place takes", () => {
    const entry = findEntry("entry.add");
    const example = entry?.examples
      .map((one) => one.output as Record<string, unknown>)
      .find((output) => "path" in output);
    // Four bytes a character, and a level every ten: the most bytes a path of a place's length has.
    const path = Array.from({ length: PLACE_MAX }, (_, i) => (i % 10 === 9 ? "/" : "𝔸")).join("");
    const text = renderResult("entry.add", {
      ...example,
      entry: "l99999",
      kind: "evidence",
      replayed: true,
      path,
    });
    const { inside, outside } = split(text);
    expect(inside).toEqual([`On: ${path}`]);
    expect(outside.join("\n")).toContain(String(example?.["on"]));
    expect(resultTokens(text)).toBeLessThanOrEqual(entry?.budget?.max ?? 0);
  });
});
