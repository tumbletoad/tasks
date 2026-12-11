// The spaces a person has in the folder new spaces go to, as the page finds them: those this
// machine does not list, by name, and nothing else there. A service runs in this process on a
// temporary home; fixture data only.
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { post } from "./http-client.ts";
import { parseMachineConfig } from "../src/config/machine-toml.ts";
import { configOf } from "./harness.ts";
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
    "before any space nothing is found; a listed space is not offered, a forgotten one is, a second copy of a listed space, the space as a restore in place moved it aside, a folder without a space, one whose space.json names none and one whose space.json is no regular file are not, a newer build's goes by its folder's name, an older build's by its own; opening one takes it off",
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
      // The space as it was before a restore in place moved it aside.
      const replaced = join(spaces, "birch.replaced-20261210T101500.000Z");
      mkdirSync(replaced);
      copyFileSync(join(birch, "space.json"), join(replaced, "space.json"));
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

describe("[A7.3.12.page.close] The page's Close is space close: the space leaves the list, its folder stays, and Open folder offers it again", () => {
  let w: HttpWorld;
  let page: (path: string, body: unknown) => Promise<{ result?: unknown; error?: unknown }>;
  beforeAll(async () => {
    w = await httpWorld("page-close", {}, { space: false });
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

  interface Listed {
    readonly spaces: readonly { id: string; name: string; state: string; copy?: string }[];
    readonly closed: readonly { id: string; name: string; folder: string }[];
    readonly unopened: readonly { id?: string; reason?: string; action?: string }[];
  }
  const listed = async () => (await page("/api/v1/space/list", {})).result as Listed;

  test(
    "Close takes the space off the list and keeps its folder; it is listed as closed and offered by name, and opens again as it was; a copy the page no longer shows is refused",
    async () => {
      const made = (await page("/api/v1/space/create", { name: "Cedar" })).result as {
        id: string;
      };
      const cedar = (await listed()).spaces.find((s) => s.id === made.id);
      expect(cedar?.state).toBe("open");
      const shown = { space: made.id, copy: cedar?.copy };

      // The answer names the folder as Open folder takes it: Open again.
      const closed = (await page("/api/v1/space/close", shown)).result as {
        name: string;
        folder: string;
      };
      expect(closed.name).toBe("Cedar");
      expect(closed.folder).toMatch(/cedar$/u);
      expect((await listed()).spaces.map((s) => s.id)).not.toContain(made.id);
      // Listed as closed, with what Open again takes.
      expect((await listed()).closed).toEqual([
        { id: made.id, name: "Cedar", folder: closed.folder },
      ]);
      expect(existsSync(join(w.home, "spaces", "cedar", "space.json"))).toBe(true);

      // Closed already: the page showed a space that is not there now.
      const again = (await page("/api/v1/space/close", shown)) as {
        error?: { code?: string };
      };
      expect(again.error?.code).toBe("space_unavailable");

      const offered = ((await page("/api/v1/space/found", {})).result as Found).spaces;
      expect(offered).toEqual([{ name: "Cedar", folder: closed.folder }]);
      const opened = (await page("/api/v1/space/open", { folder: closed.folder })) as {
        result?: { id: string; name: string };
      };
      expect(opened.result).toMatchObject({ id: made.id, name: "Cedar" });
      expect((await listed()).spaces.find((s) => s.id === made.id)?.state).toBe("open");
      expect((await listed()).closed).toEqual([]);
    },
    SLOW,
  );

  test(
    "a closed space whose database is damaged is refused with why and the way out, not opened",
    async () => {
      const made = (await page("/api/v1/space/create", { name: "Damson" })).result as {
        id: string;
      };
      const copy = (await listed()).spaces.find((s) => s.id === made.id)?.copy;
      const closed = (await page("/api/v1/space/close", { space: made.id, copy })).result as {
        folder: string;
      };
      writeFileSync(join(w.home, "spaces", "damson", "space.db"), "not a database ".repeat(400));
      const refused = (await page("/api/v1/space/open", { folder: closed.folder })) as {
        error?: { code?: string; data?: { reason?: string } };
      };
      expect(refused.error).toMatchObject({
        code: "space_unavailable",
        data: { reason: "damaged" },
      });
      // The way out the refusal leads to: the space menu lists it with Restore.
      expect((await listed()).unopened).toEqual([
        expect.objectContaining({ id: made.id, reason: "damaged", action: "restore" }),
      ]);
    },
    SLOW,
  );

  test(
    "a Close machine.toml cannot record answers with what the command line says",
    async () => {
      const made = (await page("/api/v1/space/create", { name: "Alder" })).result as {
        id: string;
      };
      const copy = (await listed()).spaces.find((s) => s.id === made.id)?.copy;
      const file = join(configOf(w.home), "machine.toml");
      const good = readFileSync(file, "utf8");
      // A hand edit left a syntax error.
      writeFileSync(file, `${good}\n[log\n`);
      try {
        const closed = (await page("/api/v1/space/close", { space: made.id, copy })).result as {
          not_remembered?: string;
        };
        expect(closed.not_remembered).toMatch(
          /^The space is closed for now, but a restart may open it again: machine\.toml cannot be read as it is\./u,
        );
      } finally {
        writeFileSync(file, good);
      }
    },
    SLOW,
  );
});

describe("[A7.3.12.page.forget] The page's Forget is space forget of an entry that is not open: it leaves the list and machine.toml, and no file is touched", () => {
  test(
    "a moved space opened where it is now: its old entry is forgotten, the space stays open from its new folder, and a restart does not bring the entry back",
    async () => {
      const w = await httpWorld("page-forget");
      try {
        const moved = join(w.root, "s", "mira-moved");
        await w.stop();
        renameSync(join(w.root, "s", "mira"), moved);
        await w.restart();
        await w.service.spacesSettled;
        const { token } = await signIn(w);
        const page = async (path: string, body: unknown) =>
          JSON.parse((await post(w.port(), path, body, { token })).body) as {
            result?: unknown;
            error?: { code?: string };
          };
        interface Listed {
          readonly spaces: readonly { id: string; state: string; folder?: string }[];
          readonly unopened: readonly { id?: string; reason?: string; folder?: string }[];
        }
        const listed = async () => (await page("/api/v1/space/list", {})).result as Listed;
        const opened = (await page("/api/v1/space/open", { folder: moved })).result as {
          id: string;
        };
        const [old] = (await listed()).unopened;
        expect(old).toMatchObject({ id: opened.id, reason: "missing" });
        const open = (await listed()).spaces[0];

        // Only an entry the page shows not open: never the open copy, nor a folder it did not show.
        const refusals = [
          { space: opened.id, folder: open?.folder },
          { space: opened.id, folder: `${old?.folder ?? ""}-other` },
        ];
        for (const asked of refusals) {
          expect((await page("/api/v1/space/forget", asked)).error?.code).toBe("space_unavailable");
        }

        const recorded = () =>
          parseMachineConfig(
            readFileSync(join(configOf(w.home), "machine.toml"), "utf8"),
            process.platform,
          ).config.spaces.map((s) => s.path);
        const before = join(w.root, "s", "mira");
        expect(recorded()).toEqual([before, moved]);
        const forgot = await page("/api/v1/space/forget", {
          space: opened.id,
          folder: old?.folder,
        });
        expect(forgot.result).toEqual({ id: opened.id, folder: old?.folder });
        expect(await listed()).toMatchObject({
          spaces: [{ id: opened.id, state: "open", folder: open?.folder }],
          unopened: [],
        });
        expect(recorded()).toEqual([moved]);
        expect(existsSync(join(moved, "space.json"))).toBe(true);

        await w.restart();
        await w.service.spacesSettled;
        const user = await w.user();
        const after = (await user.call("space/list", {}, CALL)) as {
          spaces: { state: string; folder: string }[];
        };
        expect(after.spaces.map((s) => [s.state, s.folder])).toEqual([["open", moved]]);
      } finally {
        await w.close();
      }
    },
    SLOW,
  );
});
