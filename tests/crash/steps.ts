// The schema steps of the harness's build: the tree's step (1.0), then the stand-in 1.1 that never
// ships (packages/storage/test/stand-in-steps.ts): a table, a column on the tasks and an index, it
// raises the undo floor, and it leaves the search index empty for the migration's rebuild. A space
// is created at 1.0 as this build creates it, and its first writer migrates it to 1.1 behind its
// barrier backup, so a kill inside the migration shows whether it is all or nothing. A restore of
// a barrier backup brings 1.0 back.
import { encodeRevision, type SchemaStep } from "../../packages/storage/src/schema.ts";
import { TREE_STEP } from "../../packages/storage/src/tree/schema.ts";
import { STEPS_1_1 } from "../../packages/storage/test/stand-in-steps.ts";

export const HARNESS_STEPS: readonly SchemaStep[] = STEPS_1_1;

/** The chain a new space is created with: this build's. */
export const CREATE_STEPS: readonly SchemaStep[] = [TREE_STEP];

export const REVISION_1_0 = encodeRevision({ major: 1, minor: 0 });
export const REVISION_1_1 = encodeRevision({ major: 1, minor: 1 });

/** The table the stand-in 1.1 adds: there exactly when the space is at 1.1. */
export const TABLES_1_1: readonly string[] = ["test_labels"];
