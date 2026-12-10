// file.list: what the space holds of the files a text names by ID, for the page to show each in
// place: a picture as itself, any other file as a chip. An ID the space has no file for is left
// out. The bytes come by `POST /api/v1/files/read`.
import { z } from "zod";
import { defineEntry } from "../define.ts";
import { AttachedFile, FileId } from "../files.ts";
import { FILES_PER_CALL } from "../limits.ts";

const FileListInput = z.strictObject({
  files: z.array(FileId).min(1).max(FILES_PER_CALL).describe("The files' IDs"),
});

const FileListResult = z.strictObject({
  files: z.array(AttachedFile).max(FILES_PER_CALL).describe("Those the space holds, in no order"),
});

export const fileList = defineEntry({
  name: "file.list",
  summary: "The name, type and size of the files a text names by ID.",
  kind: "read",
  actors: "user",
  scope: "space:read",
  remote: "read",
  audience: "caller",
  ops: [],
  input: FileListInput,
  output: FileListResult,
  faces: { ui: true },
  errors: ["invalid_input", "space_unavailable", "forbidden"],
  examples: [
    {
      title: "The screenshot in M-14's description",
      actor: "user",
      input: { files: ["at_4k8q2w6z0r4c8f2h6j0n4p8s2v"] },
      output: {
        files: [
          {
            id: "at_4k8q2w6z0r4c8f2h6j0n4p8s2v",
            name: "export-times.png",
            type: "image/png",
            size: 48_213,
          },
        ],
      },
    },
  ],
});
