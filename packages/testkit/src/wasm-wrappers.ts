// Imported by Vitest's and Playwright's configs, so every Node a test starts on Apple silicon loads
// wasm-wrappers.cjs first (its comment says why). Through NODE_OPTIONS, which children inherit and
// testEnv keeps: the flag itself is not allowed there, a preload is.
import { fileURLToPath } from "node:url";

/** The preload, for a Node started directly (`pnpm ttasks`); quoted, as NODE_OPTIONS reads it. */
export const WASM_WRAPPERS = fileURLToPath(new URL("./wasm-wrappers.cjs", import.meta.url));

const preload = `--require ${JSON.stringify(WASM_WRAPPERS)}`;
const given = process.env["NODE_OPTIONS"] ?? "";
if (process.platform === "darwin" && process.arch === "arm64" && !given.includes(preload)) {
  process.env["NODE_OPTIONS"] = given === "" ? preload : `${given} ${preload}`;
}
