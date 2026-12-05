// Generated files: `pnpm gen` writes them, `pnpm verify` checks they are fresh.
//
// A generator owns one folder and renders every file it must hold. The check compares the folder
// with a fresh render: a missing, changed or extra file fails. Generators register in `generators`
// below.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { CLI_NAME, MCP_SERVER_KEY } from "../packages/brand/src/index.ts";
import { OFFLINE_FILE } from "../packages/bridge/src/mcp/names.ts";
import { contractsGenerators } from "../packages/contracts/src/gen/index.ts";
import { repoRoot } from "./run.ts";

export interface Generator {
  /** Shown in messages. */
  readonly name: string;
  /** Output folder relative to the repository root. The generator owns every file in it. */
  readonly dir: string;
  /** Every file the folder must hold, keyed by path relative to `dir` with "/" separators. */
  render(): Promise<ReadonlyMap<string, string>>;
}

export const generators: readonly Generator[] = [
  {
    // The repository's default skills, `skills/<name>/SKILL.md`, which the service and the
    // bridge's offline answers below read. A bundle cannot read a file beside it, so they are
    // compiled in as the tool list is.
    name: "default skills",
    dir: "packages/service/generated",
    render: async () => {
      const source = join(repoRoot, "skills");
      const names = (await readdir(source, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const skills = await Promise.all(
        names.map(async (name) => ({
          name,
          file: (await readFile(join(source, name, "SKILL.md"), "utf8")).replaceAll("\r\n", "\n"),
        })),
      );
      return new Map([["skills.json", `${JSON.stringify({ skills }, null, 2)}\n`]]);
    },
  },
  // packages/contracts/generated/ and docs/agents/. The names come from the brand, so
  // contracts depend on nothing in the repository.
  ...contractsGenerators({ cli: CLI_NAME, mcpServerKey: MCP_SERVER_KEY }),
  {
    // The answers the bridge gives while it cannot reach the service. The build puts the file into
    // each version folder's `lib/`, and the service writes it to `<cache>` at every start. They are
    // the service's MCP endpoint's own answers, captured from the same factory, so the offline
    // tools are the online tools byte for byte.
    name: "bridge offline answers",
    dir: "packages/bridge/lib",
    render: async () => {
      // Loaded on first use: the endpoint reads contracts' generated tool list when it loads,
      // and `pnpm gen` writes that list (the generator before this one) first.
      const { offlineFileText } = await import("../packages/service/src/mcp/offline.ts");
      return new Map([[OFFLINE_FILE, await offlineFileText()]]);
    },
  },
];

async function listFiles(dir: string): Promise<string[]> {
  try {
    const found = await readdir(dir, { recursive: true, withFileTypes: true });
    return found
      .filter((d) => d.isFile())
      .map((d) => relative(dir, join(d.parentPath, d.name)).replaceAll("\\", "/"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Returns one message per stale file. Empty when every generator's folder is fresh. */
export async function checkGenerated(
  root: string,
  list: readonly Generator[] = generators,
): Promise<string[]> {
  const problems: string[] = [];
  for (const g of list) {
    const dir = join(root, g.dir);
    const expected = await g.render();
    for (const [path, content] of expected) {
      const actual = await readIfExists(join(dir, path));
      if (actual === undefined) problems.push(`${g.name}: ${g.dir}/${path} is missing`);
      else if (actual !== content) problems.push(`${g.name}: ${g.dir}/${path} is out of date`);
    }
    for (const path of await listFiles(dir)) {
      if (!expected.has(path)) problems.push(`${g.name}: ${g.dir}/${path} is not generated`);
    }
  }
  return problems;
}

/** Writes every generator's folder and removes files it no longer renders. */
export async function writeGenerated(
  root: string,
  list: readonly Generator[] = generators,
): Promise<void> {
  for (const g of list) {
    const dir = join(root, g.dir);
    const expected = await g.render();
    for (const path of await listFiles(dir)) {
      if (!expected.has(path)) await rm(join(dir, path));
    }
    for (const [path, content] of expected) {
      const target = join(dir, path);
      await mkdir(dirname(target), { recursive: true });
      if ((await readIfExists(target)) !== content) await writeFile(target, content);
    }
  }
}
