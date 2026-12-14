// The window's rules that need no Electron: what a start's arguments may name, what the command
// line's sign-in answer must look like, which navigations stay in the window, and where the window
// is put back. main.ts applies them; test/rules.test.ts holds them.

import { posix, win32 } from "node:path";
import { CLI_NAME } from "@ttasks/brand";
import { LINK_SCHEMES } from "@ttasks/web/links";
import { say } from "./words.ts";

/** A space's ID and a task's reference, as the page's routes take them (packages/web route.ts). */
const SPACE_ID = /^sp_[0-9a-z]{26}$/;
const TASK_REF = /^[A-Za-z0-9_-]{1,64}$/;

/** What a start asks the window to show: only checked IDs, never text a person wrote. */
export interface Target {
  readonly space?: string;
  readonly task?: string;
}

/** The arguments `ttasks open` passes the window, read from any argv; anything else is ignored. */
const SPACE_ARG = "--ttasks-space=";
const TASK_ARG = "--ttasks-task=";

/**
 * The spelling check's language, and its Hunspell dictionary from Electron's release
 * (`hunspell_dictionaries.zip`), named as this Chromium looks for it. Another Electron may want
 * another name: the window's network test then fails on Linux.
 */
export const SPELLING = "en-US";
export const DICTIONARY = "en-US-10-1.bdic";

/** The argument of a start that only closes the open window (`ttasks uninstall`). */
export const QUIT_ARG = "--ttasks-quit";

/**
 * The argument of a start that only writes the Start menu shortcut and exits (Windows, `ttasks
 * install --finish`): Node cannot write a shortcut's AppUserModelID, Electron can. Its value is
 * the shortcut as JSON, base64url-encoded so no quoting of the command line can change it.
 */
export const SHORTCUT_ARG = "--ttasks-shortcut=";

/** The Start menu shortcut a start asks for: where, what it runs, and the icon. */
export interface ShortcutAsked {
  readonly path: string;
  readonly target: string;
  readonly args: string;
  readonly icon: string;
}

const WINDOWS_ABSOLUTE = /^[A-Za-z]:\\[^"<>|?*\0]+$/;

/** The shortcut a start asks for, or undefined when it asks for none or not a valid one. */
export function shortcutOf(argv: readonly string[]): ShortcutAsked | undefined {
  const arg = argv.find((a) => a.startsWith(SHORTCUT_ARG));
  if (arg === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(arg.slice(SHORTCUT_ARG.length), "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { path, target, args, icon } = value as Record<string, unknown>;
  if (
    typeof path !== "string" ||
    typeof target !== "string" ||
    typeof args !== "string" ||
    typeof icon !== "string" ||
    !WINDOWS_ABSOLUTE.test(path) ||
    !path.toLowerCase().endsWith(".lnk") ||
    !WINDOWS_ABSOLUTE.test(target) ||
    !target.toLowerCase().endsWith(".exe") ||
    !WINDOWS_ABSOLUTE.test(icon) ||
    !/^[A-Za-z0-9 _-]{0,64}$/.test(args)
  ) {
    return undefined;
  }
  return { path, target, args, icon };
}

/** The argument that asks for `shortcut`. */
export const shortcutArg = (shortcut: ShortcutAsked): string =>
  `${SHORTCUT_ARG}${Buffer.from(JSON.stringify(shortcut), "utf8").toString("base64url")}`;

/** Whether a second start's hand-over asks the window to quit. */
export function asksToQuit(data: unknown): boolean {
  return typeof data === "object" && data !== null && (data as { quit?: unknown }).quit === true;
}

export function targetOf(argv: readonly string[]): Target {
  const value = (prefix: string) => argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
  return checkedTarget({ space: value(SPACE_ARG), task: value(TASK_ARG) });
}

/** A target from untrusted values: each kept only when it has its shape. */
export function checkedTarget(value: unknown): Target {
  const v = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const space =
    typeof v["space"] === "string" && SPACE_ID.test(v["space"]) ? v["space"] : undefined;
  const task = typeof v["task"] === "string" && TASK_REF.test(v["task"]) ? v["task"] : undefined;
  return { ...(space === undefined ? {} : { space }), ...(task === undefined ? {} : { task }) };
}

/** The command line's arguments that ask the service for a sign-in to `target`. */
export function signInArgs(target: Target): string[] {
  return [
    "open",
    "--print-url",
    "--json",
    ...(target.space === undefined ? [] : ["--space", target.space]),
    ...(target.task === undefined ? [] : ["--task", target.task]),
  ];
}

/** The page's route for a target, as `ttasks open` makes it, or undefined for none. */
export function routeOf(target: Target): string | undefined {
  if (target.space === undefined)
    return target.task === undefined ? undefined : `/task/${target.task}`;
  return target.task === undefined
    ? `/s/${target.space}`
    : `/s/${target.space}/task/${target.task}`;
}

/** Why the window shows no page; `restart` when starting the window again is what brings it in line. */
export interface SignInError {
  readonly message: string;
  readonly hint?: string;
  readonly restart?: true;
}

/** The answer of `ttasks open --print-url --json`: the sign-in URL, or the error to show. */
export type SignIn =
  { readonly url: string; readonly origin: string } | { readonly error: SignInError };

/** A build of TTasks: its version and build label, as the service names its own. */
export interface Build {
  readonly version: string;
  readonly build: string;
}

const SIGN_IN_URL =
  /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/#k=[A-Za-z0-9_-]{43}(?:&to=[A-Za-z0-9%._~-]{1,400})?$/;
const LABEL = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;

/**
 * Reads the command's stdout. Only a loopback URL of the sign-in's exact shape is taken, so whatever
 * else the command printed is never loaded; an error keeps only its message and hint, as text. The
 * window and the service are one build: a service of another version or build serves a page that
 * may not be this window's (an older one kept its sign-in on disk), so its sign-in is not loaded,
 * and the person is told how to make them one again (`otherBuild`).
 */
export function readSignIn(
  stdout: string,
  own: Build,
  installed: string | undefined,
): SignIn | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const p = parsed as Record<string, unknown>;
  if (typeof p["url"] === "string") {
    const match = SIGN_IN_URL.exec(p["url"]);
    const port = Number(match?.[1]);
    const service = p["service"] as Record<string, unknown> | null | undefined;
    const version = service?.["version"];
    const build = service?.["build"];
    if (match === null || port > 65535) return undefined;
    if (typeof version !== "string" || typeof build !== "string") return undefined;
    if (version !== own.version || build !== own.build) {
      return { error: otherBuild({ version, build }, own, installed) };
    }
    return { url: p["url"], origin: `http://127.0.0.1:${String(port)}` };
  }
  const error = p["error"];
  if (typeof error !== "object" || error === null) return undefined;
  const e = error as Record<string, unknown>;
  if (typeof e["message"] !== "string") return undefined;
  return {
    error: {
      message: e["message"].slice(0, 500),
      ...(typeof e["hint"] === "string" ? { hint: e["hint"].slice(0, 500) } : {}),
    },
  };
}

/**
 * What brings a window and a service of two builds in line, judged by the version the install's
 * `current` names (`installed`), which its launchers start: when the service runs it, the window is
 * the old one and starts again through the install; when the window is it, the service is the old
 * one and restarts. Without an install to judge by, both are named.
 */
function otherBuild(service: Build, own: Build, installed: string | undefined): SignInError {
  if (installed !== undefined && service.version !== own.version) {
    if (installed === service.version) return { message: say("app.windowUpdated"), restart: true };
    if (installed === own.version) {
      return { message: say("app.installed", { version: own.version, running: service.version }) };
    }
  }
  const named = (b: Build) =>
    LABEL.test(b.version) && LABEL.test(b.build) ? `${b.version} (${b.build})` : "another";
  return {
    message: `The service that runs is version ${named(service)}, and this window is ${named(own)}: they must be the same build.`,
    hint: `Run: ${CLI_NAME} service restart`,
  };
}

/** The version `current` names, from its text (Windows) or its link (`versions/<version>`). */
export function currentOf(value: string, platform: NodeJS.Platform): string | undefined {
  const name = platform === "win32" ? value : /^versions\/(.*)$/.exec(value)?.[1];
  return name !== undefined && LABEL.test(name) && !name.includes("..") ? name : undefined;
}

/**
 * The version folder a packaged window's executable sits in: `<folder>/app/ttasks-app` on Linux and
 * Windows, `<folder>/app/TTasks.app/Contents/MacOS/TTasks` on macOS.
 */
export function versionFolderOf(execPath: string, platform: NodeJS.Platform): string {
  const { dirname } = platform === "win32" ? win32 : posix;
  let folder = dirname(dirname(execPath));
  if (platform === "darwin") folder = dirname(dirname(dirname(folder)));
  return folder;
}

/** The install a packaged window belongs to, and the version folder whose command it runs. */
export interface OwnInstall {
  readonly versionFolder: string;
  /** The install's root; undefined for a window outside any install. */
  readonly root: string | undefined;
  /** The daily macOS install's copy of the app, in ~/Applications rather than a version folder. */
  readonly copy: boolean;
}

/**
 * A window in `<root>/versions/<version>/app` belongs to `<root>` and runs that version's command.
 * On macOS a window anywhere else is the daily install's copy (mac-app.ts in the service): it
 * belongs to `dailyRoot` and runs the command of the version `current` names, through `current`,
 * so it never holds on to a version an update replaced.
 */
export function ownInstall(
  execPath: string,
  platform: NodeJS.Platform,
  dailyRoot: string,
): OwnInstall {
  const { basename, dirname, join } = platform === "win32" ? win32 : posix;
  const folder = versionFolderOf(execPath, platform);
  if (basename(dirname(folder)) === "versions") {
    return { versionFolder: folder, root: dirname(dirname(folder)), copy: false };
  }
  if (platform === "darwin") {
    return { versionFolder: join(dailyRoot, "current"), root: dailyRoot, copy: true };
  }
  return { versionFolder: folder, root: undefined, copy: false };
}

/**
 * Whether the copy is of another build than the version `current` names (`installed`, from its
 * manifest): it then starts the installed one through `ttasks open`, which puts the copy in line.
 * With no version to compare (no install), it is not.
 */
export const copyIsStale = (own: Build, installed: Build | undefined): boolean =>
  installed !== undefined && (installed.version !== own.version || installed.build !== own.build);

/** The space a page path shows, checked, when it shows one. */
export const spaceOfPath = (path: string | undefined): string | undefined =>
  checkedTarget({ space: /^\/s\/([^/]+)/.exec(path ?? "")?.[1] }).space;

/** The install's own command, which starts the window of the version `current` names. */
export const restartArgs = (space: string | undefined): string[] => [
  "open",
  ...(space === undefined ? [] : ["--space", space]),
];

/** The page's themes (the root element's `data-theme`) as the theme of the window's own parts. */
const THEME_SOURCES = { system: "system", washi: "light", sumi: "dark" } as const;

/**
 * The theme the title bar, the menus and the window's dialogs take from the page's: Sumi dark,
 * Washi light, or the system's; undefined for anything else.
 */
export function themeSourceOf(value: unknown): "system" | "light" | "dark" | undefined {
  return typeof value === "string" && Object.hasOwn(THEME_SOURCES, value)
    ? THEME_SOURCES[value as keyof typeof THEME_SOURCES]
    : undefined;
}

/** Whether `url` is on `origin` (scheme, host and port), the one place the window may show. */
export function onOrigin(url: string, origin: string | undefined): boolean {
  if (origin === undefined || !URL.canParse(url)) return false;
  return new URL(url).origin === origin;
}

/**
 * Whether the window hands `url` to the person's default app: a link of a scheme the page links
 * (`LINK_SCHEMES`). Anything else, such as `file:`, `javascript:` or another app's scheme, opens
 * nothing.
 */
export function opensOutside(url: string): boolean {
  return URL.canParse(url) && LINK_SCHEMES.includes(new URL(url).protocol);
}

/**
 * Why the system refused to open an address, as `shell.openExternal` rejects with it, without
 * Electron's own "Failed to open": the system's words, or "" when it gave none.
 */
export function refusalOf(error: unknown): string {
  const said = error instanceof Error ? error.message : "";
  return said.replace(/^Failed to open(?: URL)?\s*:?\s*/i, "").trim();
}

export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const DEFAULT_SIZE = { width: 1200, height: 800 } as const;
export const MIN_SIZE = { width: 400, height: 360 } as const;

/** The window's saved place: its normal bounds and whether it was maximized. */
export interface Place {
  readonly bounds: Bounds;
  readonly maximized: boolean;
}

/** A saved place read from untrusted JSON, or undefined. */
export function readPlace(value: unknown): Place | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const bounds = v["bounds"];
  if (typeof bounds !== "object" || bounds === null) return undefined;
  const b = bounds as Record<string, unknown>;
  const n = (key: string) => (Number.isInteger(b[key]) ? (b[key] as number) : undefined);
  const [x, y, width, height] = [n("x"), n("y"), n("width"), n("height")];
  if (x === undefined || y === undefined || width === undefined || height === undefined) return;
  if (width < MIN_SIZE.width || height < MIN_SIZE.height) return undefined;
  return { bounds: { x, y, width, height }, maximized: v["maximized"] === true };
}

const fits = (b: Bounds, d: Bounds) =>
  b.x >= d.x && b.y >= d.y && b.x + b.width <= d.x + d.width && b.y + b.height <= d.y + d.height;

/**
 * The bounds to open with: the saved ones when they fit on a display that is connected now, else
 * none (Electron centres the default size). A display unplugged since never leaves the window
 * where nobody can see it.
 */
export function boundsToOpen(
  saved: Place | undefined,
  displays: readonly Bounds[],
): Bounds | undefined {
  if (saved === undefined) return undefined;
  return displays.some((d) => fits(saved.bounds, d)) ? saved.bounds : undefined;
}

/**
 * A page that signs out again this soon after a sign-in loaded does not get another one at once:
 * the window shows why instead, so a page that cannot keep a sign-in never loops.
 */
export const SIGN_IN_AGAIN_MS = 10_000;
