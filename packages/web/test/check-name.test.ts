// A check's name says the priority its circle shows, so one function makes it (row/model.ts): a
// caller that builds the message itself is how a check lost its name twice.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

describe("[A5.3.6.web.render-row] a check's name has one maker", () => {
  test("only the row's model names a check, so every check says its priority", () => {
    const src = join(import.meta.dirname, "..", "src");
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? files(join(dir, entry.name))
          : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
            ? [join(dir, entry.name)]
            : [],
      );
    const naming = files(src)
      // The message, not an operation's name as a key.
      .filter((file) =>
        /"(row\.done|row\.dropped|routine\.done)"(?!\s*:)/.test(readFileSync(file, "utf8")),
      )
      .map((file) => relative(src, file).replaceAll("\\", "/"));
    expect(naming).toEqual(["row/model.ts"]);
  });
});
