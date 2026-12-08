// file.get: a file attached to a note or to a run's request, copied into a folder of its own on
// this computer for an agent or a command line to read. The page shows a file from its bytes.
import { z } from "zod";
import { defineEntry } from "../define.ts";
import { AttachedFile, FileId } from "../files.ts";

export const FileGetInput = z.strictObject({
  file: FileId.describe("The file's ID, as the entry that carries it lists it"),
});

export const FileGetResult = AttachedFile.extend({
  path: z.string().describe("A copy of the file on this computer, to read; it goes after a day"),
});

export const fileGet = defineEntry({
  name: "file.get",
  summary: "A file attached to a note or a run's request, copied to this computer to read.",
  kind: "read",
  actors: "agent",
  scope: "space:read",
  remote: "never",
  audience: "caller",
  ops: [],
  input: FileGetInput,
  output: FileGetResult,
  faces: {
    cli: { verb: "file", positional: ["file"] },
    mcp: {
      tool: "get_file",
      title: "Read an attached file",
      description:
        "Use when an entry of a task lists a file you need, such as a screenshot: copies it to a " +
        "folder of its own on this computer and returns its path to read.",
    },
  },
  budget: { typical: 150, max: 300 },
  errors: ["invalid_input", "not_found", "forbidden"],
  examples: [
    {
      title: "The screenshot on M-14's note",
      input: { file: "at_4k8q2w6z0r4c8f2h6j0n4p8s2v" },
      output: {
        id: "at_4k8q2w6z0r4c8f2h6j0n4p8s2v",
        name: "export-times.png",
        type: "image/png",
        size: 48_213,
        path: "/home/mira/.ttasks/state/files/at_4k8q2w6z0r4c8f2h6j0n4p8s2v/export-times.png",
      },
    },
  ],
});
