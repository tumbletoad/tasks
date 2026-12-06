// pnpm gen: regenerates every generated folder.
import { generators, writeGenerated } from "./generated.ts";
import { repoRoot } from "./run.ts";

await writeGenerated(repoRoot, generators);
console.log(`gen: ${generators.map((g) => g.dir).join(", ")} written`);
