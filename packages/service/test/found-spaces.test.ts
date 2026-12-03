// The spaces a person has in the folder new spaces go to, as the page finds them: those this
// machine does not list, by name, and nothing else there. A service runs in this process on a
// temporary home; fixture data only.
import { copyFileSync, cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { post } from "./http-client.ts";
import { httpWorld, signIn, type HttpWorld } from "./http-world.ts";

const SLOW = 300_000;
const CALL = { timeoutMs: 120_000 };

interface Found {
  readonly spaces: readonly { readonly name: string; readonly folder: string }[];
}

describe("[A7.3.12.found.page] The spaces in the spaces folder that this machine does not list are offered by name, and one opens as Open folder does", () => {
  let w: HttpWorld;
  let page: (path: string, body: unknown) => Promise<{ result?: unknown; error?: unknown }>;
  beforeAll(async () => {
    w = await httpWorld("found-spaces", {}, { space: false });
    const { token } = await signIn(w);
    page = async (path, body) =>
      JSON.parse((await post(w.port(), path, body, { token })).body) as {
        result?: unknown;
        error?: unknown;
      };
  }, 300_000);
  afterAll(async () => {
    await w.close();
  }, 300_000);

  const found = async () => (await page("/api/v1/space/found", {})).result as Found;

  test(
    "before any space nothing is found; a listed space is not offered, a forgotten one is, a second copy of a listed space, a folder without a space, one whose space.json names none and one whose space.json is no regular file are not, a newer build's goes by its folder's name, an older build's by its own; opening one takes it off",
    async () => {
      expect(await found()).toEqual({ spaces: [] });

      for (const name of ["Atlas", "Birch"]) {
        expect((await page("/api/v1/space/create", { name })).error).toBeUndefined();
      }
      const spaces = join(w.home, "spaces");
      const user = await w.user();
      const birch = join(spaces, "birch");
      await user.call("space/close", { space: birch }, CALL);
      await user.call("space/forget", { space: birch }, CALL);
      mkdirSync(join(spaces, "notes"));
      mkdirSync(join(spaces, "broken"));
      writeFileSync(join(spaces, "broken", "space.json"), "{");
      mkdirSync(join(spaces, "later"));
      writeFileSync(join(spaces, "later", "space.json"), JSON.stringify({ tasks_space: 99 }));
      // A space an earlier build made (older-words.test.ts).
      cpSync(join(import.meta.dirname, "fixtures", "older-words", "space"), join(spaces, "older"), {
        recursive: true,
      });
      mkdirSync(join(spaces, "atlas-copy"));
      copyFileSync(join(spaces, "atlas", "space.json"), join(spaces, "atlas-copy", "space.json"));
      mkdirSync(join(spaces, "odd", "space.json"), { recursive: true });
      // A link to the space.json of a forgotten space outside the folder, where this OS lets a
      // test make one: not offered as that space.
      const far = join(w.root, "far");
      expect(
        (await page("/api/v1/space/create", { name: "Faraway", folder: far })).error,
      ).toBeUndefined();
      await user.call("space/close", { space: far }, CALL);
      await user.call("space/forget", { space: far }, CALL);
      mkdirSync(join(spaces, "linked"));
      try {
        symlinkSync(join(far, "space.json"), join(spaces, "linked", "space.json"), "file");
      } catch {
        // No link without the right to make one (Windows outside developer mode).
      }

      const now = await found();
      expect(now.spaces.map((s) => s.name)).toEqual(["Birch", "later", "Mira"]);
      const offered = now.spaces[0];
      if (offered === undefined) throw new Error("Birch is not offered");
      expect(offered.folder).toMatch(/birch$/u);

      // The folder as offered opens the space, which the list then holds again.
      const opened = (await page("/api/v1/space/open", { folder: offered.folder })) as {
        result?: { name: string };
      };
      expect(opened.result?.name).toBe("Birch");
      const older = (await found()).spaces.find((s) => s.name === "Mira");
      const migrated = (await page("/api/v1/space/open", { folder: older?.folder })) as {
        result?: { name: string };
      };
      expect(migrated.result?.name).toBe("Mira");
      expect((await found()).spaces.map((s) => s.name)).toEqual(["later"]);
    },
    SLOW,
  );
});
