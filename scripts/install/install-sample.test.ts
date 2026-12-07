// The install's sample: with --sample (-Sample) a test build's install makes the space "Sample" in
// <data>/spaces/sample, complete or not at all, beside the spaces that are there and touching none
// of them; a later install with the option keeps the folder that is there; without the option
// there is none. Every install goes into a root below this file's own temporary folder.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe as suite, expect, test } from "vitest";
import { HAS_INSTALLER, snapshot } from "./test/kit.ts";
import {
  expectInstalled,
  homes,
  install,
  output,
  SLOW,
  useInstallFolder,
} from "./test/install-file.ts";

/** The installers: install.sh on Linux and macOS, install.ps1 on Windows. */
const describe = suite.runIf(HAS_INSTALLER);

useInstallFolder("sample");

describe("[A2.3.12.4.install.sample] the install's sample space, on request only", () => {
  test(
    "made only when asked, beside a space that is there, and kept as it is by a later install",
    () => {
      const root = join(homes, "sample");
      const spaces = join(root, "spaces");
      const sample = join(spaces, "sample");
      expectInstalled(root, install({ root }));
      expect(existsSync(sample), "made without --sample").toBe(false);

      // A space of the person's own, which the sample leaves as it is.
      const own = join(spaces, "work");
      mkdirSync(own, { recursive: true });
      writeFileSync(join(own, "space.json"), "{}\n");
      const theirs = snapshot(own);

      const made = install({ root, sample: true });
      expectInstalled(root, made);
      expect(made.stdout, output(made)).toContain("Found on this computer");
      const manifest = JSON.parse(readFileSync(join(sample, "space.json"), "utf8")) as {
        name: string;
      };
      expect(manifest.name).toBe("Sample");
      expect(readdirSync(spaces).sort()).toEqual(["sample", "work"]);
      expect(snapshot(own)).toEqual(theirs);

      const before = snapshot(sample);
      const again = install({ root, sample: true });
      expectInstalled(root, again);
      expect(again.stdout, output(again)).toMatch(/is there already, so it stays as it is/);
      expect(snapshot(sample)).toEqual(before);
    },
    SLOW,
  );
});
