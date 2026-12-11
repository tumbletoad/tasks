// How the host (Cloudflare Workers static assets, as hosting/wrangler.jsonc sets it up) answers an
// address of the site: a page at its short address, a redirect from any other address of the page,
// a file at its own path, and the nearest 404.html for what the site lacks. The link check, the
// browser tests' server and the check of the live site all answer through `answer`, so what the
// tests pass is what the live check holds the host to.
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, relative } from "node:path";

/** Whether the host serves a file of the site, by its path there, or reads it as its settings. */
export const isServed = (path: string): boolean =>
  !["_headers", "_redirects", ".assetsignore"].includes(path);

/** The files the host serves from the folder `root`, by their paths there. */
export const servedFiles = (root: string): Set<string> =>
  new Set(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
      .filter(isServed),
  );

/** A page's short address, from its file: without `.html`, and a folder's index as the folder. */
export const shortPath = (file: string): string =>
  `/${file.replace(/(^|\/)index\.html$/, "$1").replace(/\.html$/, "")}`;

/**
 * The files that may be the page a path names by a page's form (its file, its folder's index, or
 * either without `.html`), in the order the host tries them; none for a path of another form.
 */
function pageFiles(path: string): string[] | undefined {
  if (/(^|\/)index\.html$/.test(path)) {
    return [path, `${path.slice(0, -"/index.html".length)}.html`];
  }
  if (path.endsWith(".html")) return [path, `${path.slice(0, -".html".length)}/index.html`];
  if (/(^|\/)index$/.test(path)) return [`${path}.html`, `${path.slice(0, -"/index".length)}.html`];
  if (path === "" || path.endsWith("/")) return [`${path}index.html`, `${path.slice(0, -1)}.html`];
  return undefined;
}

export type Answer =
  | { readonly status: 200 | 404; readonly file: string }
  | { readonly status: 307; readonly location: string };

/**
 * The host's answer to an address's path, with `html_handling: "auto-trailing-slash"` and
 * `not_found_handling: "404-page"`. Limit: two pages with the same bytes are told apart here and
 * not by the host, which compares them by their hash.
 */
export function answer(files: ReadonlySet<string>, pathname: string): Answer {
  const path = pathname
    .split("/")
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    })
    .join("/")
    .replace(/\/+/g, "/")
    .slice(1);
  const named = pageFiles(path);
  if (named === undefined && files.has(path)) return { status: 200, file: path };
  const file = (named ?? [`${path}.html`, `${path}/index.html`]).find((f) => files.has(f));
  if (file !== undefined) {
    const short = shortPath(file);
    return short === `/${path}` ? { status: 200, file } : { status: 307, location: short };
  }
  for (let folder = path; folder !== "";) {
    folder = folder.slice(0, Math.max(0, folder.lastIndexOf("/")));
    const notFound = folder === "" ? "404.html" : `${folder}/404.html`;
    if (files.has(notFound)) return { status: 404, file: notFound };
  }
  return { status: 404, file: "" };
}

/**
 * The headers `_headers` gives every answer, by name. The site keeps one rule, for `/*`: a rule
 * for some addresses only is refused, since the imitation here does not match addresses.
 */
export function siteHeaders(text: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      if (line.trim() !== "/*") throw new Error(`_headers: only a rule for /* is known: ${line}`);
      continue;
    }
    const at = line.indexOf(":");
    headers.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
  return headers;
}

/** The media type the host gives a file, by its extension. */
export const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
  ".xml": "application/xml",
};

/** The folder `root` served as the host serves it, at an address of this computer, until closed. */
export async function serveSite(
  root: string,
): Promise<{ origin: string; close: () => Promise<void> }> {
  const files = servedFiles(root);
  const headers = Object.fromEntries(siteHeaders(readFileSync(join(root, "_headers"), "utf8")));
  const server = createServer((request, response) => {
    const found = answer(files, new URL(request.url ?? "/", "http://site").pathname);
    if (found.status === 307) {
      response.writeHead(307, { ...headers, location: found.location }).end();
      return;
    }
    const type = TYPES[extname(found.file)] ?? "application/octet-stream";
    response
      .writeHead(found.status, { ...headers, "content-type": type })
      .end(found.file === "" ? "" : readFileSync(join(root, found.file)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}
