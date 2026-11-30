// The chain of schema steps this build creates and opens: the tree's step, the first and only. A
// space of an older format (0.1 to 0.6) is a revision this build does not know, and the build that
// made it still opens it. A later step goes after the tree's, in a file of its own here.
import type { SchemaStep } from "../src/schema.ts";
import { TREE_STEP } from "../src/tree/schema.ts";

export const SCHEMA_STEPS: readonly SchemaStep[] = [TREE_STEP];
