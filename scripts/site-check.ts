// `pnpm --dir hosting site-check [address]`: asks the site at the address (by default the site's own, after a
// publish) whether it answers as the host should (site-host.ts) for this checkout's site/: each
// page at its short address with the page's own bytes, its `.html` address leading there, a missing
// address answered by the 404 page with status 404, and every answer carrying the headers of
// `_headers`.
import { readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { WEBSITE } from "../packages/brand/src/index.ts";
import { answer, servedFiles, shortPath, SITE, siteHeaders, TYPES } from "./site-host.ts";

/** What the site at `origin` answers differently from the host serving `root`, one line each. */
export async function checkSite(origin: string, root: string = SITE): Promise<string[]> {
  const files = servedFiles(root);
  const headers = siteHeaders(readFileSync(join(root, "_headers"), "utf8"));
  const pages = [...files].filter((file) => file.endsWith(".html") && !file.endsWith("404.html"));
  const paths = [
    ...pages.flatMap((file) => [shortPath(file), `/${file}`]),
    ...pages.filter((file) => file.includes("/index.html")).map((file) => `/${dirname(file)}`),
    ...[...files].filter((file) => file.endsWith(".css")).map((file) => `/${file}`),
    "/no/such/page",
  ];
  const problems: string[] = [];
  await Promise.all(
    paths.map(async (path) => {
      const wrong = (what: string) => problems.push(`${path} ${what}`);
      const expected = answer(files, path);
      const response = await fetch(new URL(path, origin), { redirect: "manual" }).catch(
        (error: unknown) => {
          wrong(`could not be asked: ${String((error as Error).cause ?? error)}`);
        },
      );
      if (response === undefined) return;
      const body = Buffer.from(await response.arrayBuffer());
      if (response.status !== expected.status) {
        wrong(`answers ${String(response.status)}, not ${String(expected.status)}`);
      } else if (expected.status === 307) {
        const location = response.headers.get("location");
        if (location !== expected.location) {
          wrong(`leads to ${location ?? "nowhere"}, not ${expected.location}`);
        }
      } else {
        const type = response.headers.get("content-type")?.split(";")[0];
        if (type !== TYPES[extname(expected.file)]) wrong(`has the type ${type ?? "none"}`);
        if (!body.equals(readFileSync(join(root, expected.file)))) {
          wrong(`is not site/${expected.file} as this checkout has it`);
        }
      }
      for (const [name, value] of headers) {
        const live = response.headers.get(name);
        if (live !== value) wrong(`has ${name}: ${live ?? "none"}`);
      }
    }),
  );
  return problems.sort();
}

if (import.meta.main) {
  const [origin = `https://${WEBSITE}`] = process.argv.slice(2);
  const problems = await checkSite(origin);
  for (const problem of problems) console.error(problem);
  console.log(
    problems.length === 0
      ? `${origin} answers as the host should for every page.`
      : `${origin}: ${String(problems.length)} answers differ.`,
  );
  process.exitCode = problems.length === 0 ? 0 : 1;
}
