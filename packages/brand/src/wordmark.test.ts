// The name's files (`pnpm icons`): their gate is the icon's gate, one drawing, in each cut; their
// letters are outlines, so they need no font; and one of each follows the system's light or dark.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { gatePath, GATE_COLORS, REGULAR, SMALL } from "./gate.ts";
import { wordmarkFile } from "./icons.ts";

const read = (cut: "regular" | "small", fill: "ink" | "paper" | "auto") =>
  readFileSync(wordmarkFile(cut, fill), "utf8");

describe("[A7.3.2.brand.wordmark] the name is the gate with asks, drawn from the icon's own gate", () => {
  test("the wordmark's gate is the icon's gate, in the regular and in the heavier cut", () => {
    for (const [cut, p] of [
      ["regular", REGULAR],
      ["small", SMALL],
    ] as const) {
      for (const fill of ["ink", "paper", "auto"] as const) {
        const paths = [...read(cut, fill).matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);
        expect(paths[0], `${cut} ${fill}`).toBe(gatePath(p));
        expect(paths).toHaveLength(2);
      }
    }
  });

  test("its letters are outlines, and its colours are the icon's: ink, paper, or the system's choice", () => {
    for (const cut of ["regular", "small"] as const) {
      for (const fill of ["ink", "paper", "auto"] as const) {
        const svg = read(cut, fill);
        expect(svg).not.toMatch(/<text|font-family/);
        if (fill !== "auto") expect(svg).toContain(`fill="${GATE_COLORS[fill]}"`);
        else {
          expect(svg).toContain(`.m{fill:${GATE_COLORS.ink}}`);
          expect(svg).toContain(`@media (prefers-color-scheme:dark){.m{fill:${GATE_COLORS.paper}}`);
        }
      }
    }
  });
});
