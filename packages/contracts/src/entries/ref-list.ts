// ref.list: what the space holds of the references a text names, such as M-14, for the page to
// link each to its task, page or routine. A reference of another prefix, of nothing, of a source
// or of a routine in the Trash is left out: it stays text.
import { z } from "zod";
import { defineEntry } from "../define.ts";
import { REFS_PER_CALL } from "../limits.ts";
import { patterns } from "../schemas.ts";
import { M14, M3 } from "./fixture.ts";

const Ref = z.string().max(20).regex(patterns.taskRef).describe("A reference, such as M-14");

const RefListInput = z.strictObject({
  refs: z.array(Ref).min(1).max(REFS_PER_CALL).describe("The references"),
});

const Held = z.strictObject({
  ref: Ref,
  kind: z.enum(["task", "page", "routine"]).describe("What it names"),
  title: z.string().describe("Its title"),
});

const RefListResult = z.strictObject({
  refs: z.array(Held).max(REFS_PER_CALL).describe("Those the space holds, in no order"),
});

export const refList = defineEntry({
  name: "ref.list",
  summary: "What the references a text names are: a task, a page or a routine, and its title.",
  kind: "read",
  actors: "user",
  scope: "space:read",
  remote: "read",
  audience: "caller",
  ops: [],
  input: RefListInput,
  output: RefListResult,
  faces: { ui: true },
  errors: ["invalid_input", "space_unavailable", "forbidden"],
  examples: [
    {
      title: "The references in a note: two tasks, another system's key and a number not given out",
      actor: "user",
      input: { refs: [M3.ref, M14.ref, "PROJ-14", "M-999999"] },
      output: {
        refs: [
          { ref: M3.ref, kind: "task", title: "Fix DST bug in reports" },
          { ref: M14.ref, kind: "task", title: "Fix appointment time zones" },
        ],
      },
    },
  ],
});
