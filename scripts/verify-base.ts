// What `pnpm verify` and `pnpm check` share: verify's arguments, and the paths a change touched
// since a commit, from git.
import { spawnSync } from "node:child_process";
import { repoRoot } from "./run.ts";

/**
 * A slice of verify, so CI can spread it over several machines: the static checks or the product
 * tests. Together the parts are every step.
 */
const VERIFY_PARTS = ["checks", "product"] as const;
export type VerifyPart = (typeof VERIFY_PARTS)[number];

export interface VerifyOptions {
  /** Null runs every part. */
  part: VerifyPart | null;
  /** `index/count`: one of that many even slices of the product part's test files. */
  shard: string | null;
  /** Run only the product test files the change since the merge base with this revision reaches. */
  base: string | null;
}

/** The verify options. Throws on an argument it does not know, so a typo never skips anything. */
export function parseVerifyArgs(args: readonly string[]): VerifyOptions {
  const options: VerifyOptions = { part: null, shard: null, base: null };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") continue;
    if (arg === "--part") {
      const value = args[++i] ?? "";
      const part = VERIFY_PARTS.find((p) => p === value);
      if (part === undefined) {
        throw new Error(
          `--part takes one of ${VERIFY_PARTS.join(", ")}, not ${JSON.stringify(value)}`,
        );
      }
      if (options.part !== null && options.part !== part) {
        throw new Error(`--part is given twice: ${options.part} and ${part}`);
      }
      options.part = part;
    } else if (arg === "--shard") {
      const value = args[++i] ?? "";
      const m = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value);
      if (m === null || Number(m[1]) > Number(m[2])) {
        throw new Error(`--shard takes index/count, such as 1/4, not ${JSON.stringify(value)}`);
      }
      if (options.shard !== null && options.shard !== value) {
        throw new Error(`--shard is given twice: ${options.shard} and ${value}`);
      }
      options.shard = value;
    } else if (arg === "--base") {
      const value = args[++i];
      if (value === undefined || value.startsWith("-")) throw new Error("--base takes a revision");
      options.base = value;
    } else {
      throw new Error(`unknown argument ${JSON.stringify(arg)}. Use --part, --shard or --base.`);
    }
  }
  if (options.shard !== null && options.part !== "product") {
    throw new Error("--shard needs --part product");
  }
  if (options.base !== null && options.part === "checks") {
    throw new Error("--base chooses product tests: it needs --part product, or no part");
  }
  return options;
}

/** Runs git and returns its stdout, or null when it fails. */
export type Git = (args: readonly string[]) => string | null;

export const git: Git = (args) => {
  const result = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return result.status === 0 ? result.stdout : null;
};

/** Every path changed since a commit: committed, staged, unstaged and untracked. */
export function changedSince(run: Git, sha: string): string[] | null {
  const tracked = run(["diff", "--name-only", "--no-renames", "-z", sha, "--"]);
  const untracked = run(["ls-files", "--others", "--exclude-standard", "-z"]);
  if (tracked === null || untracked === null) return null;
  return [...tracked.split("\0"), ...untracked.split("\0")].filter((p) => p !== "");
}
