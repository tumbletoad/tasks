// The chain of schema steps this build creates and opens: the tree's step, then each later step in
// a file of its own here. A space of an older format (0.1 to 0.6) is a revision this build does not
// know, and the build that made it still opens it.
import type { SchemaStep } from "../src/schema.ts";
import { TREE_STEP } from "../src/tree/schema.ts";
import { NODE_LAUNCHES_STEP } from "./1001-node-launches.ts";
import { ATTACHMENTS_STEP } from "./1002-attachments.ts";
import { BLOCKED_STEP } from "./1003-blocked.ts";
import { ROUTINE_CHOICE_STEP } from "./1004-routine-choice.ts";
import { PICTURE_SIZE_STEP } from "./1005-picture-size.ts";
import { SEARCH_WORDS_STEP } from "./1006-search-words.ts";

export const SCHEMA_STEPS: readonly SchemaStep[] = [
  TREE_STEP,
  NODE_LAUNCHES_STEP,
  ATTACHMENTS_STEP,
  BLOCKED_STEP,
  ROUTINE_CHOICE_STEP,
  PICTURE_SIZE_STEP,
  SEARCH_WORDS_STEP,
];
