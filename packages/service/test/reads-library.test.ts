// What the library reads give for pages and sources at each level, through the request path: a
// page on the space, an area, a project in it, a task in that project and a task right in the
// area, each read with what holds it; the library's search by area and by project, which finds the
// pages and the sources there; the pages the feed's snapshot carries; and the page Trash. Every
// answer is held to the transcript the repository keeps. Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readSnapshot } from "../src/http/feed.ts";
import { opCall, type Caller } from "../src/ops/index.ts";
import { Normaliser, Transcript } from "../../testkit/src/transcript.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";

type Json = Record<string, unknown>;
let w: ContractWorld & { root: string };
const LONG = 120_000;

beforeAll(async () => {
  w = await contractWorld("reads-library");
}, LONG);
afterAll(async () => {
  await w.close();
}, LONG);

const USER: Caller = { class: "cli-interactive", env: {} };
const call = async (op: string, input: Json): Promise<Json> =>
  (await opCall(w.service.ops, USER, { op, input })) as Json;

let n = 0;
const rid = () => `fixture-reads-library-${String((n += 1)).padStart(6, "0")}`;

describe("[S2.replay.reads-library] pages and sources at every level, as the library reads them", () => {
  test(
    "each page with what holds it; the library by area and by project; the snapshot's pages; the page Trash",
    async () => {
      const transcript = new Transcript(
        join(import.meta.dirname, "transcripts", "replay", "reads-library.jsonl"),
        true,
      );
      // The world's clock is not pinned: a change's time is left out.
      const named = new Normaliser({ root: w.root }, ["at", "deleted_at"]);
      const added = await call("task.add", {
        tasks: [
          { title: "Fixture lamp", under: "Fixhouse" },
          { title: "Fixture tiles", under: "Fixhouse/Fixattic" },
        ],
        request_id: rid(),
      });
      const [lamp, tiles] = (added["tasks"] as Json[]).map((t) => String(t["ref"]));
      if (tiles === undefined || lamp === undefined) throw new Error("no tasks");

      const pages: string[] = [];
      const page = async (on: Json, title: string) => {
        const made = await call("page.write", {
          action: "create",
          ...on,
          title,
          brief: `Fixture brief of ${title}`,
          body: `## Fixnotes\n\nFixture words of ${title}.`,
          why: "fixture",
          request_id: rid(),
        });
        pages.push(String(made["target"]));
        transcript.add(named.value({ wrote: title, answer: made }));
      };
      await page({ on: "space" }, "Fixspace page");
      await page({ on: "Fixhouse" }, "Fixarea page");
      await page({ on: "Fixhouse/Fixattic" }, "Fixproject page");
      await page({ on: tiles }, "Fixtiles page");
      await page({ on: lamp }, "Fixlamp page");
      for (const [task, title] of [
        [tiles, "Fixtiles plan"],
        [lamp, "Fixlamp plan"],
      ] as const) {
        const made = await call("page.write", {
          action: "create",
          on: task,
          source: { kind: "doc", title },
          why: "fixture",
          request_id: rid(),
        });
        transcript.add(named.value({ source: title, answer: made }));
      }

      for (const target of pages) {
        transcript.add(named.value({ read: target, answer: await call("page.read", { target }) }));
      }
      for (const q of [
        "project:Fixhouse",
        "project:Fixhouse/Fixattic",
        "fixture project:Fixhouse",
        "fixtiles",
        "fixtiles project:Fixhouse",
        "fixlamp project:Fixhouse",
        "fixtiles project:Fixhouse/Fixattic",
      ]) {
        transcript.add(
          named.value({ search: q, answer: await call("task.search", { q, scope: "library" }) }),
        );
      }

      const served = w.service.ops.spaces()[0];
      if (served?.reader === undefined) throw new Error("no space is served");
      transcript.add(named.value({ snapshot: (await readSnapshot(served.reader)).pages }));

      for (const target of [pages[1], pages[3]]) {
        await call("page.write", { action: "trash", target, why: "fixture", request_id: rid() });
      }
      transcript.add(named.value({ trashed: await call("page.trashed", {}) }));
      transcript.close();
      expect(pages).toHaveLength(5);
    },
    LONG,
  );
});
