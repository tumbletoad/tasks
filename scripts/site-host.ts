// How the host (Cloudflare Workers static assets, as hosting/wrangler.jsonc sets it up) answers an
// address of the site: a page at its short address, a redirect from any other address of the page,
// a file at its own path, and the nearest 404.html for what the site lacks. The link check, the
// browser tests' server and the check of the live site all answer through `answer`, so what the
// tests pass is what the live check holds the host to.
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** The site's folder, as the host serves it. */
export const SITE = fileURLToPath(new URL("../site/", import.meta.url));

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

export type Answer =
  | { readonly status: 200 | 404; readonly file: string }
  | { readonly status: 307; readonly location: string };

/**
 * The host's answer to an address's path, with `html_handling: "auto-trailing-slash"` and
 * `not_found_handling: "404-page"`, for the addresses this site has: a file at its own path, a page
 * at its short address, a page's file name and a folder without its slash leading there, and the
 * root 404.html for the rest. Limit: forms the site never links (`/install/`, `/docs.html`, an
 * encoded name, a folder's own 404.html) get the 404 page here and an answer of their own there.
 */
export function answer(files: ReadonlySet<string>, pathname: string): Answer {
  const path = pathname.slice(1);
  if (files.has(path)) {
    return path.endsWith(".html")
      ? { status: 307, location: shortPath(path) }
      : { status: 200, file: path };
  }
  const page = path === "" || path.endsWith("/") ? `${path}index.html` : `${path}.html`;
  if (files.has(page)) {
    const short = shortPath(page);
    return short === pathname ? { status: 200, file: page } : { status: 307, location: short };
  }
  if (files.has(`${path}/index.html`)) return { status: 307, location: `${pathname}/` };
  return { status: 404, file: "404.html" };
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
      .end(readFileSync(join(root, found.file)));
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
