// A project an answer names by its ID is one the agent can recognise: the same answer gives its
// path inside the data block, the name a call takes back.
import { registry } from "@ttasks/contracts";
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

/** The text inside the data blocks, and outside them. */
function split(text: string): { inside: string; outside: string } {
  const marker = new RegExp(`<<${DATA_WORD} ([0-9A-Z]{4,8}): `, "u").exec(text)?.[1];
  if (marker === undefined) return { inside: "", outside: text };
  const inside: string[] = [];
  const outside: string[] = [];
  let open = false;
  for (const line of text.split("\n")) {
    if (line === openMarker(marker)) open = true;
    else if (line === closeMarker(marker)) open = false;
    else (open ? inside : outside).push(line);
  }
  return { inside: inside.join("\n"), outside: outside.join("\n") };
}

describe("[A3.tools.project-named] a project's ID in an answer comes with its path", () => {
  test("every project an example answer names by ID outside the data block has its path inside it", () => {
    const bare: string[] = [];
    let checked = 0;
    // A command only the person gives answers the person, who named the project.
    for (const entry of registry.filter((one) => one.actors !== "user")) {
      entry.examples.forEach((example, i) => {
        const { inside, outside } = split(renderResult(entry.name, example.output));
        for (const id of new Set(outside.match(PROJECT_ID) ?? [])) {
          checked += 1;
          const path = PATHS[id] ?? `no path known for ${id}`;
          if (!inside.includes(path)) bare.push(`${entry.name} example ${String(i)}: ${id}`);
        }
      });
    }
    expect(bare).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(5);
  });
});
