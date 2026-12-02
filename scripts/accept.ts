// pnpm accept <part> --installed <root or folder>: runs the tests of one part against an
// installed build:
//   - an install root that an install script made (it holds home.marker and current): its
//     current version folder, and the root itself for the tests of the install as installed,
//   - a built version folder (`pnpm build` writes one to dist/<platform>/<version>/), or a
//     folder holding exactly one.
// The tests that start a service and `ttasks` processes lay out a test install of the version
// folder in their own temporary TTASKS_HOME and run it through its launcher
// (packages/cli/test/cli-harness.ts), so no test changes the install it was given.
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { createVitest } from "vitest/node";
import { idsInTitle } from "./test-ids.ts";

/**
 * The parts: the test IDs each one runs. Each test named here must run against the build the
 * variables below name, or the part runs it from source and passes without testing the build.
 */
export const PARTS: Readonly<Record<string, readonly string[]>> = {
  // The build's own check (build.yml): the CLI's acceptance, with the folder's integrity and
  // runtime rows and `ttasks mcp` as the build's own bridge through the launcher; the space verbs,
  // whose writes, backups and restores run in the built service's storage, space-admin and
  // maintenance workers; and `ttasks shim` through the folder's launcher against its own service.
  build: ["A2.3.10.cli.accept", "A2.3.10.cli.space", "A4.5.shim.installed"],
  // After `pnpm smoke`, against the install it made: the CLI, the space verbs, a space an older
  // version wrote, and the install root as installed.
  smoke: [
    "A2.3.10.cli.accept",
    "A2.3.10.cli.space",
    "A2.3.10.cli.space.older",
    "A2.3.12.4.install.installed-root",
  ],
};

/** The variable that tells the test harness which built version folder to run. */
export const INSTALLED_VAR = "TTASKS_ACCEPT_INSTALLED";
/** The variable that names the install root, when `--installed` names one. */
export const INSTALL_ROOT_VAR = "TTASKS_ACCEPT_INSTALL_ROOT";

/**
 * The version folder an install root's `current` names: a link to versions/<v>, or on
 * Windows a text file holding <v>. Undefined when `root` is no install root.
 */
export function currentFolderOf(path: string): string | undefined {
  const root = resolve(path);
  const current = join(root, "current");
  if (!existsSync(join(root, "home.marker")) || !existsSync(current)) return undefined;
  let folder: string;
  try {
    folder = lstatSync(current).isSymbolicLink()
      ? realpathSync.native(current)
      : join(root, "versions", readFileSync(current, "utf8").trim());
  } catch {
    return undefined;
  }
  return existsSync(join(folder, "manifest.json")) ? folder : undefined;
}

/**
 * The version folder `--installed` names: the folder itself when it has a manifest.json, else the
 * one version folder inside it. Undefined when there is no single one.
 */
export function versionFolderOf(path: string): string | undefined {
  const folder = resolve(path);
  if (existsSync(join(folder, "manifest.json"))) return folder;
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return undefined;
  const inside = readdirSync(folder)
    .map((name) => join(folder, name))
    .filter((child) => existsSync(join(child, "manifest.json")));
  return inside.length === 1 ? inside[0] : undefined;
}

export interface AcceptArgs {
  readonly part: string;
  readonly installed: string;
}

const USAGE = `usage: pnpm accept <${Object.keys(PARTS).join("|")}> --installed <root or folder>`;

export function parseAcceptArgs(argv: readonly string[]): AcceptArgs | string {
  const [part, flag, installed, ...rest] = argv;
  if (flag !== "--installed" || installed === undefined || rest.length > 0) return USAGE;
  if (part === undefined || PARTS[part] === undefined) return `no part ${String(part)}. ${USAGE}`;
  return { part, installed };
}

/** One message per ID of the part that no test of the run carries: the part would pass without it. */
export function unselected(
  part: string,
  ids: readonly string[],
  testNames: readonly string[],
): string[] {
  const carried = new Set(testNames.flatMap(idsInTitle));
  return ids
    .filter((id) => !carried.has(id))
    .map((id) => `${part}: no test of the product project carries "${id}", so nothing runs it`);
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function run(argv: readonly string[]): Promise<number> {
  const args = parseAcceptArgs(argv);
  if (typeof args === "string") {
    console.error(args);
    return 2;
  }
  const current = currentFolderOf(args.installed);
  const folder = current ?? versionFolderOf(args.installed);
  if (folder === undefined) {
    console.error(
      "--installed names no install root (home.marker and current) and no version folder (manifest.json).",
    );
    return 2;
  }
  if (current !== undefined) {
    console.log(`against the install at ${resolve(args.installed)}, version folder ${folder}`);
    process.env[INSTALL_ROOT_VAR] = resolve(args.installed);
  } else {
    console.log(`against the built version folder ${folder}`);
  }
  process.env[INSTALLED_VAR] = folder;
  const ids = PARTS[args.part] ?? [];
  console.log(`running ${args.part}: ${ids.join(", ")}`);
  const vitest = await createVitest({
    watch: false,
    project: ["product"],
    testNamePattern: new RegExp(`\\[(${ids.map(escape).join("|")})\\]`),
  });
  let result: Awaited<ReturnType<typeof vitest.start>>;
  try {
    result = await vitest.start();
  } finally {
    await vitest.close();
  }
  // Tests the pattern leaves out are still collected, so a part's ID that no test of the run
  // carries is one the part names in vain.
  const names = result.testModules.flatMap((m) =>
    [...m.children.allTests()].map((t) => t.fullName),
  );
  const missing = unselected(args.part, ids, names);
  for (const m of missing) console.error(m);
  const passed = result.unhandledErrors.length === 0 && result.testModules.every((m) => m.ok());
  return passed && missing.length === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await run(process.argv.slice(2)));
