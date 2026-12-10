// The schema steps of the harness's build: this build's steps (to 1.4), then the stand-in 1.5 that never
// ships (packages/storage/test/stand-in-steps.ts): a table, a column on the tasks and an index, it
// raises the undo floor, and it leaves the search index empty for the migration's rebuild. A space
// is created at 1.4 as this build creates it, and its first writer migrates it to 1.5 behind its
// barrier backup, so a kill inside the migration shows whether it is all or nothing. A restore of
// a barrier backup brings 1.4 back.
import { encodeRevision, type SchemaStep } from "../../packages/storage/src/schema.ts";
import { STEPS_1_5 } from "../../packages/storage/test/stand-in-steps.ts";

export const HARNESS_STEPS: readonly SchemaStep[] = STEPS_1_5;

export const REVISION_1_4 = encodeRevision({ major: 1, minor: 4 });
export const REVISION_1_5 = encodeRevision({ major: 1, minor: 5 });

/** The table the stand-in 1.5 adds: there exactly when the space is at 1.5. */
export const TABLES_1_5: readonly string[] = ["test_labels"];
