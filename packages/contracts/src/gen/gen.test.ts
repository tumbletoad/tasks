// The generated files: fresh, and byte-stable on every OS. `pnpm verify`
// also compares the generated folder with a fresh render, with the brand's names.
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test, vi } from "vitest";
import { realHome } from "../../../testkit/src/real-home.ts";
import { registry } from "../registry.ts";
import { renderArtefacts } from "./artefacts.ts";
import { contractsGenerator } from "./index.ts";

const generatedDir = fileURLToPath(new URL("../../generated/", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

function unsortedKeys(value: unknown, path = "$"): string[] {
  if (Array.isArray(value))
    return value.flatMap((v, i) => unsortedKeys(v, `${path}[${String(i)}]`));
  if (value === null || typeof value !== "object") return [];
  const keys = Object.keys(value);
  const sorted = [...keys].sort();
  const here = keys.join() === sorted.join() ? [] : [path];
  return [
    ...here,
    ...keys.flatMap((k) => unsortedKeys((value as Record<string, unknown>)[k], `${path}.${k}`)),
  ];
}

describe("[A3.5.registry.generated] the generated files are fresh and byte-stable", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("the checked-in packages/contracts/generated/ matches a fresh render", async () => {
    const expected = renderArtefacts(registry);
    const onDisk = (await readdir(generatedDir)).sort();
    expect(onDisk).toEqual([...expected.keys()].sort());
    for (const [file, content] of expected) {
      expect(await readFile(`${generatedDir}${file}`, "utf8"), file).toBe(content);
    }
  });

  test("the render does not depend on the clock or on the registry's order", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-12T08:00:00Z"));
    const first = renderArtefacts(registry);
    vi.setSystemTime(new Date("2031-02-03T23:59:59Z"));
    expect(renderArtefacts(registry)).toEqual(first);
    expect(renderArtefacts([...registry].reverse())).toEqual(first);
  });

  test("every file is LF only, ends with one newline and holds no machine path", () => {
    const machinePaths = [repoRoot, repoRoot.replaceAll("\\", "/"), realHome()].filter(
      (p) => p.length > 4,
    );
    for (const [file, content] of renderArtefacts(registry)) {
      expect(content.includes("\r"), `${file} has CR`).toBe(false);
      expect(content.endsWith("\n") && !content.endsWith("\n\n"), file).toBe(true);
      for (const path of machinePaths)
        expect(content.includes(path), `${file}: ${path}`).toBe(false);
    }
  });

  test("every JSON file has sorted keys at every level", () => {
    for (const [file, content] of renderArtefacts(registry)) {
      if (!file.endsWith(".json")) continue;
      expect(unsortedKeys(JSON.parse(content)), file).toEqual([]);
    }
  });

  test("the generator refuses a registry that fails the check", async () => {
    const status = registry[0];
    const mcp = { tool: "acme_status", title: "Status", description: "Use to see the status." };
    const contracts = contractsGenerator("acme", [{ ...status, faces: { ...status.faces, mcp } }]);
    await expect(contracts.render()).rejects.toThrow(
      /a tool name does not start with the MCP server key/,
    );
  });
});
