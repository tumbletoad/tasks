// Loaded by every Node a run from source starts on Apple silicon (wasm-wrappers.ts), before any
// WebAssembly: Node strips TypeScript with amaro, a WebAssembly module, in every thread. V8 14
// replaces a JS-to-WebAssembly wrapper with a faster one after 1,000 calls while another thread may
// be running it, and that thread dies with SIGILL (nodejs/node#67467). Never replacing it avoids
// that. Remove this file and its uses once the pinned Node holds the fix. Plain JavaScript: a
// TypeScript file would run amaro before the flag is set.
"use strict";
const { process } = globalThis;
if (process.platform === "darwin" && process.arch === "arm64") {
  process
    .getBuiltinModule("node:v8")
    .setFlagsFromString("--wasm-wrapper-tiering-budget=1000000000");
}
