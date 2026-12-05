import { describe, expect, test } from "vitest";
import { repositoryFiles } from "./machine-facts.ts";
import { repoRoot } from "./run.ts";

// Where Markdown may live, each place with the reader it serves. Prose anywhere else is a plan,
// a note or a specification that the code and its tests should hold instead.
const PLACES: readonly { place: RegExp; reader: string }[] = [
  { place: /^(README|VISION)\.md$/, reader: "a visitor to the repository, and the owner's vision" },
  { place: /^(AGENTS|CLAUDE)\.md$/, reader: "a person or an agent who works on the code" },
  { place: /^docs\/user\/[^/]+\.md$/, reader: "the person who uses TTasks, also on the site" },
  { place: /^docs\/promises-and-limits\.md$/, reader: "the person: what TTasks promises" },
  { place: /^docs\/PLAN\.md$/, reader: "whoever builds what is not built yet" },
  { place: /^docs\/protocol\/[^/]+\.md$/, reader: "a second implementation of a protocol" },
  { place: /^skills\/(README\.md|[^/]+\/SKILL\.md)$/, reader: "the agents TTasks gives skills" },
  { place: /^packages\/launcher-win\/README\.md$/, reader: "whoever builds the C programs" },
  { place: /^fixtures\/[^/]+\/README\.md$/, reader: "whoever records the fixtures again" },
  { place: /^apps\/[^/]+\/NOTICES\.md$/, reader: "the licences of what an app follows" },
];

describe("[A7.3.3.docs.markdown-map] Markdown lives only where a reader looks for it", () => {
  test("every Markdown file in the repository stands in a place on the map", () => {
    const stray = repositoryFiles(repoRoot).filter(
      (file) => /\.md$/i.test(file) && !PLACES.some(({ place }) => place.test(file)),
    );
    expect(stray, "move it where its reader looks, or add the place to PLACES").toEqual([]);
  });

  test("a place no file stands in leaves the map", () => {
    const files = repositoryFiles(repoRoot);
    const empty = PLACES.filter(({ place }) => !files.some((file) => place.test(file)));
    expect(empty.map(({ reader }) => reader)).toEqual([]);
  });
});
