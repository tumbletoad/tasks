// The chain of schema steps this build creates and opens: the tree's step, the first and only. A
// space of an older format (0.1 to 0.6, the steps in this folder) is a revision this build does not
// know, and the build that made it still opens it. Those steps stay for storage's own tests of
// today's writer and the replay (test/revisions.ts) until today's writer is deleted.
import type { SchemaStep } from "../src/schema.ts";
import { TREE_STEP } from "../src/tree/schema.ts";

export const SCHEMA_STEPS: readonly SchemaStep[] = [TREE_STEP];
