// The site (site/) is static files that open from the file system and from any host as they are:
// whole, leading nowhere but to the repository and its licence, running no script, and showing the
// product's current name, icon, font and colours.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { RELEASE_REPOSITORY } from "../packages/brand/src/index.ts";
import { SITE, siteCopies } from "./site.ts";

const REPOSITORY = `https://github.com/${RELEASE_REPOSITORY}`;
const OUTSIDE = new Set([REPOSITORY, `${REPOSITORY}/blob/main/LICENSE`]);

const read = (path: string): string => readFileSync(join(SITE, path), "utf8");

/** Every address in an HTML file's attributes or a stylesheet's url(), with the file it is in. */
function addresses(path: string): { from: string; to: string }[] {
  const text = read(path);
  const found = path.endsWith(".css")
    ? [...text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1] ?? "")
    : [...text.matchAll(/\s(?:href|src|srcset)="([^"]+)"/g)].flatMap((m) =>
        (m[1] ?? "").split(",").map((part) => part.trim().split(/\s+/)[0] ?? ""),
      );
  return found.map((to) => ({ from: path, to }));
}

/** The page and the stylesheets it links, and every address in them. */
function referenced(): { from: string; to: string }[] {
  const page = addresses("index.html");
  const sheets = page.filter(({ to }) => to.endsWith(".css")).map(({ to }) => to);
  return [...page, ...sheets.flatMap((sheet) => addresses(sheet))];
}

describe("[A7.site.whole] the site is whole as static files", () => {
  test("every file the page and its stylesheets refer to is in site/", () => {
    const missing = referenced()
      .filter(({ to }) => !OUTSIDE.has(to))
      .filter(({ from, to }) => !existsSync(join(SITE, dirname(from), to)));
    expect(missing).toEqual([]);
  });

  test("no address leads out of the site but the repository and its licence", () => {
    const leaving = referenced().filter(({ to }) => /^[a-z][a-z0-9+.-]*:|^\/\//i.test(to));
    expect(leaving.filter(({ to }) => !OUTSIDE.has(to))).toEqual([]);
    expect(new Set(leaving.map(({ to }) => to))).toEqual(OUTSIDE);
  });

  test("it runs no script", () => {
    const page = read("index.html");
    expect(page).not.toMatch(/<script|<iframe|<object|<embed|<form|\son[a-z]+=|javascript:/i);
  });
});

describe("[A7.site.brand] the site's name, icon, font and colours are the product's current ones", () => {
  test("each copy in site/ is what `pnpm site` writes now", () => {
    const stale = [...siteCopies()]
      .filter(([path, data]) => {
        const at = join(SITE, path);
        return !existsSync(at) || !readFileSync(at).equals(Buffer.from(data));
      })
      .map(([path]) => path);
    expect(stale, "run pnpm site and commit what it wrote").toEqual([]);
  });
});
