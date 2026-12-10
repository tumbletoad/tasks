// The schema steps of the harness's build: this build's steps, then the stand-in next step that
// never ships (packages/storage/test/stand-in-steps.ts): a table, a column on the tasks and an
// index, it raises the undo floor, and it leaves the search index empty for the migration's
// rebuild. A space is created at this build's revision, and its first writer migrates it to the
// next behind its barrier backup, so a kill inside the migration shows whether it is all or
// nothing. A restore of a barrier backup brings this build's revision back.
import type { SchemaStep } from "../../packages/storage/src/schema.ts";
import { STEPS_NEXT } from "../../packages/storage/test/stand-in-steps.ts";

export const HARNESS_STEPS: readonly SchemaStep[] = STEPS_NEXT;
