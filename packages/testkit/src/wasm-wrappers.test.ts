import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { testEnv } from "./env.ts";
import { WASM_WRAPPERS } from "./wasm-wrappers.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const APPLE_SILICON = process.platform === "darwin" && process.arch === "arm64";
/** Prints whether this Node loaded the preload before its own code. */
const LOADED = `process.stdout.write(String(require.cache[${JSON.stringify(WASM_WRAPPERS)}] !== undefined))`;

const loaded = (args: readonly string[], env: NodeJS.ProcessEnv): string => {
  const run = spawnSync(process.execPath, [...args, "-e", LOADED], {
    cwd: ROOT,
    env,
    encoding: "utf8",
  });
  expect(run.stderr).toBe("");
  return run.stdout;
};

describe("[A7.3.3.check.wasm-wrappers] Every Node a run from source starts on Apple silicon loads the preload that holds V8's wrapper tier-up off, and no other platform's does", () => {
  test("a test's own worker, and a child a test starts with its clean environment", () => {
    expect(createRequire(import.meta.url).cache[WASM_WRAPPERS] !== undefined).toBe(APPLE_SILICON);
    expect(loaded([], testEnv())).toBe(String(APPLE_SILICON));
  });

  test("a child of Playwright's run, and the service from source that `pnpm ttasks` starts", () => {
    const bare = testEnv({ NODE_OPTIONS: undefined });
    const config = new URL("../../../tests/e2e/playwright.config.ts", import.meta.url).href;
    const playwright = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `await import(${JSON.stringify(config)}); process.stdout.write(process.env.NODE_OPTIONS ?? "")`,
      ],
      { cwd: ROOT, env: bare, encoding: "utf8" },
    );
    expect(playwright.stdout.includes(WASM_WRAPPERS)).toBe(APPLE_SILICON);

    const script = (
      JSON.parse(readFileSync(`${ROOT}package.json`, "utf8")) as {
        scripts: Record<string, string>;
      }
    ).scripts["ttasks"];
    const [node, ...args] = script?.split(" ") ?? [];
    expect(node).toBe("node");
    expect(args.at(-1)).toBe("packages/cli/src/bin.ts");
    // Started directly, so on its own command line on every platform: the preload sets nothing off
    // Apple silicon.
    expect(loaded(args.slice(0, -1), bare)).toBe("true");
  });
});
