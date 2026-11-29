// The test files that use fast-check, directly or through a module of the repository they import:
// the nightly deep job runs each with a new seed, so a file added later is in it without a list.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const IMPORT = /(?:\bfrom|\bimport\s*\(?)\s*["']([^"']+)["']/g;
const TEST = /\.test\.tsx?$/;

/** The tracked test files under `root` that reach fast-check, sorted. */
export function fastCheckTests(root: string): string[] {
  const listed = spawnSync("git", ["ls-files", "-z", "*.test.ts", "*.test.tsx"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
  });
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  const reaches = new Map<string, boolean>();
  const reach = (file: string): boolean => {
    const known = reaches.get(file);
    if (known !== undefined) return known;
    reaches.set(file, false);
    let found = false;
    for (const [, spec] of readFileSync(join(root, file), "utf8").matchAll(IMPORT)) {
      if (spec === "fast-check") found = true;
      else if (spec?.startsWith(".") === true) {
        const next = join(dirname(file), spec).replaceAll("\\", "/");
        if (existsSync(join(root, next)) && reach(next)) found = true;
      }
      if (found) break;
    }
    reaches.set(file, found);
    return found;
  };
  return listed.stdout
    .split("\0")
    .filter((f) => TEST.test(f) && reach(f))
    .sort();
}

if (import.meta.main) {
  console.log(fastCheckTests(join(dirname(fileURLToPath(import.meta.url)), "..")).join(" "));
}
