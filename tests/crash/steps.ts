// The schema steps of the harness's build: this build's steps (to 1.2), then the stand-in 1.3 that never
// ships (packages/storage/test/stand-in-steps.ts): a table, a column on the tasks and an index, it
// raises the undo floor, and it leaves the search index empty for the migration's rebuild. A space
// is created at 1.2 as this build creates it, and its first writer migrates it to 1.3 behind its
// barrier backup, so a kill inside the migration shows whether it is all or nothing. A restore of
// a barrier backup brings 1.2 back.
import { encodeRevision, type SchemaStep } from "../../packages/storage/src/schema.ts";
import { STEPS_1_3 } from "../../packages/storage/test/stand-in-steps.ts";

export const HARNESS_STEPS: readonly SchemaStep[] = STEPS_1_3;

export const REVISION_1_2 = encodeRevision({ major: 1, minor: 2 });
export const REVISION_1_3 = encodeRevision({ major: 1, minor: 3 });

/** The table the stand-in 1.3 adds: there exactly when the space is at 1.3. */
export const TABLES_1_3: readonly string[] = ["test_labels"];
