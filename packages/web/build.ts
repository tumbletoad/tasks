// Builds the page with Vite into a folder the service serves through `HttpStart.ui`
// and the version folder ships as `ui/`. The output loads under
// the service's strict CSP and nothing else:
// - no inline script or style: one external module script and one stylesheet;
// - every asset is a file of this origin with a content hash in its name (assetsInlineLimit 0,
//   so nothing becomes a data: URL), and no public folder;
// - every script, stylesheet and module preload carries a Subresource Integrity hash of its bytes
//   as written, added after the build;
// - no service worker, no module-preload polyfill, no source maps;
// - one script: a lazy chunk would load without an integrity hash, so the build refuses a second
//   one;
// - the theme's custom properties come from the theme data (src/theme, `virtual:theme-tokens.css`),
//   so the stylesheet and the contrast test read the same values;
// - a web app manifest and its icons at the root, and no service worker;
// - `index.html` keeps the service's two placeholders: `__TTASKS_NONCE__` (the per-response style
//   nonce, in `<meta name="csp-nonce">`) and `__TTASKS_BUILD__` (the serving build, sent back as
//   the build header).
//
//   pnpm build:web [<out>]        default out: packages/web/dist
import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin, type Rolldown } from "vite";
import { PRODUCT_NAME } from "@ttasks/brand";
import { FAVICON_SVG, ICON_SVG, iconPng } from "@ttasks/brand/icons";
import { SUMI, shippedThemeCss } from "./src/theme/themes.ts";

export const WEB_DIR = dirname(fileURLToPath(import.meta.url));
/** Where `pnpm build:web` writes, and where `ttasks serve` from source looks (cli/src/bin.ts). */
export const WEB_DIST = join(WEB_DIR, "dist");

/** `sha384-<base64>` of a file's bytes. */
export const sriOf = (bytes: Buffer): string =>
  `sha384-${createHash("sha384").update(bytes).digest("base64")}`;

/**
 * Adds `integrity="sha384-…"` to every same-origin script, stylesheet and module preload of
 * index.html, from the files as written. Returns the URLs it covered.
 */
export function addIntegrity(out: string): string[] {
  const indexPath = join(out, "index.html");
  const covered: string[] = [];
  const html = readFileSync(indexPath, "utf8").replace(
    /<(script|link)\b([^>]*?)\s(src|href)="(\/assets\/[^"]+\.(?:js|css))"([^>]*)>/g,
    (_tag, name: string, before: string, attr: string, url: string, after: string) => {
      if (/\sintegrity=/.test(before + after)) throw new Error(`${url} has an integrity already`);
      covered.push(url);
      const sri = sriOf(readFileSync(join(out, ...url.split("/"))));
      return `<${name}${before} ${attr}="${url}" integrity="${sri}"${after}>`;
    },
  );
  writeFileSync(indexPath, html);
  return covered;
}

/** The product's name in the page's title, from packages/brand. */
const brandTitle: Plugin = {
  name: "brand-title",
  transformIndexHtml: {
    order: "pre",
    handler: (html) => html.replaceAll("%PRODUCT_NAME%", PRODUCT_NAME),
  },
};

/** The theme's custom properties, from the theme data: themes are data, never CSS. */
const THEME_MODULE = "virtual:theme-tokens.css";
const themeTokens: Plugin = {
  name: "theme-tokens",
  resolveId: (id) => (id === THEME_MODULE ? `\0${THEME_MODULE}` : undefined),
  load: (id) => (id === `\0${THEME_MODULE}` ? shippedThemeCss() : undefined),
};

/**
 * The web app manifest: Chromium-family browsers can install the page as an app
 * window, and no service worker is registered (U27). The name and the icon come from
 * packages/brand. The tab's icon is the gate that follows the browser's light or dark, with the
 * Sumi tile as a PNG behind it for a browser that takes no SVG.
 */
const webManifest: Plugin = {
  name: "web-manifest",
  transformIndexHtml: {
    order: "post",
    handler: () => [
      { tag: "link", attrs: { rel: "manifest", href: "/manifest.webmanifest" }, injectTo: "head" },
      {
        tag: "link",
        attrs: { rel: "icon", href: "/icon-32.png", sizes: "32x32", type: "image/png" },
        injectTo: "head",
      },
      {
        tag: "link",
        attrs: { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
        injectTo: "head",
      },
      { tag: "meta", attrs: { name: "theme-color", content: SUMI.tokens.bg }, injectTo: "head" },
    ],
  },
  generateBundle() {
    const { bg } = SUMI.tokens;
    const manifest = {
      id: "/",
      name: PRODUCT_NAME,
      short_name: PRODUCT_NAME,
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: bg,
      theme_color: bg,
      icons: [
        { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      ],
    };
    const files: [string, string | Buffer][] = [
      ["manifest.webmanifest", `${JSON.stringify(manifest, null, 2)}\n`],
      ["icon.svg", readFileSync(ICON_SVG)],
      ["favicon.svg", readFileSync(FAVICON_SVG)],
      ["icon-32.png", readFileSync(iconPng(32))],
      ["icon-192.png", readFileSync(iconPng(192))],
      ["icon-512.png", readFileSync(iconPng(512))],
    ];
    for (const [fileName, source] of files) this.emitFile({ type: "asset", fileName, source });
  },
};

export interface BuiltWeb {
  readonly out: string;
  /** Every file written, as forward-slash paths relative to `out`, sorted. */
  readonly files: string[];
  /** The URLs that got an integrity hash. */
  readonly integrity: string[];
  /**
   * The bundled modules from npm packages, as forward-slash paths relative to `root`, for the
   * version folder's THIRD_PARTY.txt.
   */
  readonly npmInputs: string[];
}

/** The end of the last `asProduction` call: each waits for the one before it. */
let productionQueue: Promise<unknown> = Promise.resolve();

/**
 * Runs `work` with NODE_ENV set to `production`, and gives the caller's value back after. Vite
 * reads NODE_ENV itself, whatever `mode` says: any other value makes a development build, whose
 * JSX carries the absolute source path of every component. Vitest sets `test`. NODE_ENV
 * belongs to the whole process, so calls run one at a time: two at once would each give the other's
 * value back, and one would build with the caller's.
 */
export function asProduction<T>(work: () => Promise<T>): Promise<T> {
  const run = productionQueue.then(async () => {
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      return await work();
    } finally {
      if (before === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = before;
    }
  });
  productionQueue = run.catch(() => undefined);
  return run;
}

/** Builds the page into `out`, which is replaced. `root` is the repository, for npmInputs. */
export async function buildWeb(out: string = WEB_DIST, root?: string): Promise<BuiltWeb> {
  const target = resolve(out);
  rmSync(target, { recursive: true, force: true });
  const result = await asProduction(() => viteBuild(target));
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
  const files: string[] = [];
  const modules = new Set<string>();
  for (const output of outputs) {
    for (const item of output.output) {
      files.push(item.fileName);
      if (item.type === "chunk") for (const id of item.moduleIds) modules.add(id);
    }
  }
  // A second script would be a lazy chunk, which the browser loads without an integrity hash.
  const scripts = files.filter((f) => f.endsWith(".js"));
  if (scripts.length !== 1) {
    throw new Error(`The page must build to one script, not ${String(scripts.length)}`);
  }
  const base = root ?? join(WEB_DIR, "..", "..");
  const npmInputs = [...modules]
    .filter((id) => id.includes(`${sep}node_modules${sep}`) || id.includes("/node_modules/"))
    .map((id) => relative(base, id).split(sep).join("/"))
    .sort();
  return { out: target, files: files.sort(), integrity: addIntegrity(target), npmInputs };
}

/** Vite's production build of the page into `target`. */
function viteBuild(target: string): ReturnType<typeof build> {
  return build({
    root: WEB_DIR,
    configFile: false,
    envDir: false,
    // Always the production build, whatever NODE_ENV the caller runs with: see asProduction.
    mode: "production",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "warn",
    base: "/",
    publicDir: false,
    plugins: [brandTitle, themeTokens, webManifest],
    build: {
      outDir: target,
      emptyOutDir: true,
      assetsInlineLimit: 0,
      modulePreload: { polyfill: false },
      cssCodeSplit: false,
      sourcemap: false,
      reportCompressedSize: false,
      // One script by design; its budget is the build test's, compressed.
      chunkSizeWarningLimit: 1024,
      target: "es2024",
      rolldownOptions: {
        // React libraries mark modules "use client" for server rendering, which this page has none of.
        onLog: (level, log, handle) => {
          if (log.code !== "MODULE_LEVEL_DIRECTIVE") handle(level, log);
        },
      },
    },
  });
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const built = await buildWeb(process.argv[2] ?? WEB_DIST);
  process.stdout.write(`${built.out}\n${built.files.map((f) => `  ${f}\n`).join("")}`);
}
