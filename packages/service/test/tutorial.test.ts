// The tutorial as the page asks for it: made the first time, in the spaces folder, with its chapters
// and steps in order, its page and its text for agents, all written as the person; opened as it is
// on every later ask, also after it was closed. Beside the person's one space it leaves that space
// the one a new tab opens. A service runs in this process on a temporary
// home; fixture data only.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TUTORIAL_SPACE, WEBSITE } from "@ttasks/brand";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { KEYMAP, type Binding } from "../../web/src/keys/keymap.ts";
import {
  TUTORIAL_CHAPTERS,
  TUTORIAL_LAST,
  TUTORIAL_PAGE,
  TUTORIAL_FOR_AGENTS,
} from "../src/hub/tutorial-steps.ts";
import { post } from "./http-client.ts";
import { httpWorld, signIn, type HttpWorld } from "./http-world.ts";

const SLOW = 300_000;
const CALL = { timeoutMs: 120_000 };

interface Made {
  readonly id: string;
  readonly name: string;
}

interface Row {
  readonly key: string;
  readonly kind: string;
  readonly parent?: string;
  readonly title: string;
  readonly depth: number;
}

describe("[S7.tutorial.make] The tutorial is made once, in the person's name, and opened as it is when asked again", () => {
  let w: HttpWorld;
  let page: (path: string, body: unknown) => Promise<{ result?: unknown; error?: unknown }>;
  beforeAll(async () => {
    w = await httpWorld("tutorial", {}, { space: false });
    const { token } = await signIn(w);
    page = async (path, body) =>
      JSON.parse((await post(w.port(), path, body, { token })).body) as {
        result?: unknown;
        error?: unknown;
      };
  }, SLOW);
  afterAll(async () => {
    await w.close();
  }, SLOW);

  const tutorial = async (): Promise<Made> => {
    const answer = await page("/api/v1/space/tutorial", {});
    expect(answer.error).toBeUndefined();
    return answer.result as Made;
  };

  test(
    "holds every chapter with its steps in order, the last step after them, the page and the text for agents; leaves the person's one space the default; asked again, also once closed, it is the same space with what the person did in it",
    async () => {
      const work = (await page("/api/v1/space/create", { name: "Work" })).result as Made;
      const made = await tutorial();
      const listed = (await page("/api/v1/space/list", {})).result as { default: string | null };
      expect(listed.default).toBe(work.id);
      expect(made.name).toBe(TUTORIAL_SPACE);
      expect(existsSync(join(w.home, "spaces", "tutorial", "space.json"))).toBe(true);
      const user = await w.user();
      const op = (op: string, input: Record<string, unknown>) =>
        user.call("op/call", { space: made.id, op, input }, CALL);

      const { projects } = (await op("group.manage", { action: "list" })) as {
        projects: { path: string }[];
      };
      expect(projects.map((project) => project.path)).toEqual(
        TUTORIAL_CHAPTERS.map((chapter) => chapter.name),
      );
      // A chapter's steps are one write, so the tree lists them in the space's order.
      const { rows } = (await op("tree.list", { root: "space" })) as { rows: Row[] };
      const tops = rows.filter((row) => row.depth === 1);
      expect(tops.filter((row) => row.kind === "task").map((row) => row.title)).toEqual([
        TUTORIAL_LAST.title,
      ]);
      for (const chapter of TUTORIAL_CHAPTERS) {
        const project = tops.find((row) => row.title === chapter.name);
        expect(rows.filter((row) => row.parent === project?.key).map((row) => row.title)).toEqual(
          chapter.steps.map((step) => step.title),
        );
      }

      const library = (await op("page.read", { target: "space" })) as {
        instruction?: { text?: string };
        pages?: { title: string }[];
      };
      expect(JSON.stringify(library)).toContain(TUTORIAL_PAGE.title);
      // An agent's step asks through the person's note to agents, as a person asks any agent.
      for (const asked of TUTORIAL_CHAPTERS.flatMap((chapter) => chapter.steps)) {
        if (asked.toAgents === undefined) continue;
        const key = rows.find((row) => row.title === asked.title)?.key;
        const got = (await op("task.get", { task: key })) as {
          task: { instructions: { text: string; for_agents: boolean; author: string }[] };
        };
        expect(got.task.instructions).toEqual([
          expect.objectContaining({ text: asked.toAgents, for_agents: true, author: "user" }),
        ]);
      }

      // What the person does in it stays: a step checked off is still checked off.
      const first = TUTORIAL_CHAPTERS[0]?.steps[0]?.title ?? "";
      const step = rows.find((row) => row.title === first);
      const { as_of: base } = (await op("task.get", { task: step?.key })) as { as_of: string };
      await op("task.finish", { task: step?.key, base, request_id: crypto.randomUUID() });

      expect((await tutorial()).id).toBe(made.id);
      await user.call("space/close", { space: made.id }, CALL);
      expect((await tutorial()).id).toBe(made.id);
      const again = (await op("tree.list", { root: "space" })) as { rows: Row[] };
      expect(again.rows.length).toBe(rows.length);
      const read = (await op("task.get", { task: step?.key })) as { task: { lifecycle: string } };
      expect(read.task.lifecycle).toBe("completed");
    },
    SLOW,
  );
});

describe("[S7.tutorial.links] Every link of the tutorial reaches a page of the docs, at a heading it has", () => {
  test("each page and heading is in the site's docs", () => {
    const texts = [
      ...TUTORIAL_CHAPTERS.flatMap((chapter) => chapter.steps),
      TUTORIAL_LAST,
      { description: TUTORIAL_PAGE.body + TUTORIAL_FOR_AGENTS },
    ].map((step) => step.description);
    const docs = new URL("../../../site/docs/", import.meta.url);
    const links = texts.flatMap((text) => [
      ...text.matchAll(new RegExp(`https://${WEBSITE}/docs/([a-z-]+)\\.html(?:#([a-z-]+))?`, "gu")),
    ]);
    expect(links.length).toBeGreaterThan(15);
    for (const [, page, at] of links) {
      const html = readFileSync(new URL(`${page ?? ""}.html`, docs), "utf8");
      if (at !== undefined) expect(html, `${page ?? ""}#${at}`).toContain(`id="${at}"`);
    }
  });
});

describe("[S7.tutorial.keys] Every key a step tells the person to press is a key of the page", () => {
  test("each single character a step puts in code is a key in the page's keymap", () => {
    const pressed = new Set(
      KEYMAP.flatMap((action) =>
        action.keys.flatMap((binding: Binding) => [binding.key, ...(binding.after ?? [])]),
      ),
    );
    const named = [...TUTORIAL_CHAPTERS.flatMap((chapter) => chapter.steps), TUTORIAL_LAST]
      .flatMap((step) => [...step.description.matchAll(/`(.)`/gu)])
      .map(([, key]) => key ?? "");
    expect(named.length).toBeGreaterThan(5);
    for (const key of named) expect(pressed, key).toContain(key);
  });
});

describe("[S7.tutorial.shipped] The spaces that come with the app are none of the person's own", () => {
  let w: HttpWorld;
  let page: (path: string, body: unknown) => Promise<{ result?: unknown; error?: unknown }>;
  beforeAll(async () => {
    w = await httpWorld("tutorial-shipped", {}, { space: false });
    const { token } = await signIn(w);
    page = async (path, body) =>
      JSON.parse((await post(w.port(), path, body, { token })).body) as {
        result?: unknown;
        error?: unknown;
      };
  }, SLOW);
  afterAll(async () => {
    await w.close();
  }, SLOW);

  test(
    "beside the test sample alone the tutorial makes no default; listed and found, both are marked as the app's, and a space of the person's is not",
    async () => {
      const sample = (await page("/api/v1/space/create", { name: "Sample" })).result as Made;
      const made = (await page("/api/v1/space/tutorial", {})).result as Made;
      const listed = (await page("/api/v1/space/list", {})).result as { default: string | null };
      expect(listed.default).toBeNull();

      const work = (await page("/api/v1/space/create", { name: "Work" })).result as Made;
      // Listed, open and closed, the app's are marked as the app's.
      const marks = (rows: readonly { name: string; shipped?: true }[]) =>
        Object.fromEntries(rows.map((row) => [row.name, row.shipped ?? false]));
      const shippedMarks = { Sample: true, [TUTORIAL_SPACE]: true, Work: false };
      const open = (await page("/api/v1/space/list", {})).result as {
        spaces: { name: string; shipped?: true }[];
      };
      expect(marks(open.spaces)).toEqual(shippedMarks);
      for (const space of [sample, made, work])
        await page("/api/v1/space/close", { space: space.id });
      const closed = (await page("/api/v1/space/list", {})).result as {
        closed: { name: string; shipped?: true }[];
      };
      expect(marks(closed.closed)).toEqual(shippedMarks);
      const found = (await page("/api/v1/space/found", {})).result as {
        spaces: { name: string; shipped?: true }[];
      };
      expect(found.spaces).toEqual([
        expect.objectContaining({ name: "Sample", shipped: true }),
        expect.objectContaining({ name: TUTORIAL_SPACE, shipped: true }),
        expect.not.objectContaining({ shipped: true }),
      ]);
      expect(found.spaces[2]?.name).toBe("Work");
    },
    SLOW,
  );
});
