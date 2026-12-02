// What `ttasks uninstall` says, the install's message's sibling (install.ts): before the question,
// what goes, what is ended and what stays; after it, the result first and one aligned row each for
// what was removed, what was ended, what stays and how to come back.
import { posix, win32 } from "node:path";
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import type { TerminalStyle } from "@ttasks/brand/terminal";

/** What the uninstall's plan names (version/uninstall.ts planUninstall). */
export interface UninstallFacts {
  readonly platform: NodeJS.Platform;
  readonly root: string;
  readonly bin: string;
  readonly desktopEntry: string | undefined;
  readonly removals: readonly { readonly path: string; readonly kind: string }[];
  readonly unproven: readonly { readonly path: string; readonly why: string }[];
  readonly windowsEntries: {
    readonly startMenu: boolean;
    readonly path: boolean;
    readonly apps: boolean;
  };
  readonly data: string;
  readonly backups: string;
}

/** The agent apps' step: the homes it took an entry or a block from, what stays, what failed. */
export interface AgentsTaken {
  /** Each home once, by its app's name; its instance only where one app has two homes. */
  readonly removed: readonly {
    readonly app: string;
    readonly home: string;
    readonly instance?: string;
  }[];
  /** What the person changed, or setup did not write: it stays, with why in a few words. */
  readonly kept: readonly { readonly what: string; readonly file: string; readonly why: string }[];
  /** What could not be taken back, each in one line: the uninstall stops there. */
  readonly failed: readonly string[];
}

/** What the uninstall did, step by step. */
export interface UninstallDone {
  readonly agents: AgentsTaken;
  /** The service's entry was taken back. */
  readonly service: boolean;
  /** Windows: the account entries that went, those that stay with why, and those that failed. */
  readonly windowsEntries: {
    readonly startMenu: boolean;
    readonly path: boolean;
    readonly apps: boolean;
    readonly kept: readonly string[];
    readonly failed: readonly string[];
  };
  /** Windows: what still ran of the program and was seen gone after its end. */
  readonly ended: readonly string[];
  /** Windows: what still runs of the program: its files go once it ends. */
  readonly running: readonly string[];
  readonly removed: readonly string[];
  /** Folders that stay because they hold files the install did not place. */
  readonly kept: readonly string[];
  /** What could not be removed, and the code the OS gave: it is left for the person. */
  readonly failed: readonly { readonly path: string; readonly code: string | undefined }[];
}

/** Why a path could not be removed, in words. */
function failedWhy(code: string | undefined): string {
  if (code === "EBUSY") return "in use by a running program";
  if (code === "EPERM" || code === "EACCES") return "no permission";
  return "it could not be removed";
}

const WINDOWS_ENTRY: Readonly<Record<string, string>> = {
  "windows:start-menu": "its Start menu entry",
  "windows:path": "the entry it added to your Path",
  "windows:apps": "its entry in Settings > Apps",
};

/** "a", "a and b", "a, b and c". */
const listed = (items: readonly string[]): string =>
  items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;

/** The rows, each label once beside its first line, as the install's message has them. */
function rows(style: TerminalStyle, list: readonly [string, readonly string[]][]): string[] {
  return list
    .filter(([, lines]) => lines.length > 0)
    .flatMap(([label, lines]) =>
      lines.map((line, n) => `  ${n === 0 ? style.dim(label.padEnd(9)) : " ".repeat(9)}  ${line}`),
    );
}

/**
 * The program and its command, as the paths among `paths` show them. `partly`: something of the
 * program stays, so only the versions that went are named, not the program.
 */
function programLines(
  facts: UninstallFacts,
  paths: readonly string[],
  versions: readonly string[],
  style: TerminalStyle,
  partly = false,
): string[] {
  const { basename, dirname } = facts.platform === "win32" ? win32 : posix;
  const command = paths.some((path) => dirname(path) === facts.bin);
  const program = paths.some((path) => path.startsWith(facts.root));
  const which = versions.length === 0 ? "" : ` (${listed(versions)})`;
  const went = facts.removals
    .filter((r) => r.kind === "version" && paths.includes(r.path))
    .map((r) => basename(r.path));
  const what = !partly
    ? [`the program${which}, in ${style.dim(facts.root)}`]
    : went.length === 0
      ? []
      : [
          `${went.length === 1 ? "version" : "versions"} ${listed(went)}, in ${style.dim(facts.root)}`,
        ];
  return [
    ...(program ? what : []),
    ...(command ? [`the ${style.command(CLI_NAME)} command, in ${style.dim(facts.bin)}`] : []),
  ];
}

const entryWords = (desktop: boolean, windows: { startMenu: boolean; apps: boolean }) => [
  ...(desktop ? ["its entry in your apps"] : []),
  ...(windows.startMenu ? ["its Start menu entry"] : []),
  ...(windows.apps ? ["its entry in Settings > Apps"] : []),
];

const keptLines = (facts: UninstallFacts, style: TerminalStyle): string[] => [
  `your data, in ${style.dim(facts.data)}`,
  `the backups of your spaces, in ${style.dim(facts.backups)}`,
  ...facts.unproven.map(
    (u) => `${style.dim(u.path)}, which it cannot prove it installed: ${u.why}`,
  ),
];

/** Before the question: what goes, what is ended and what stays. */
export function uninstallPlanMessage(
  facts: UninstallFacts,
  elsewhere: readonly string[],
  style: TerminalStyle,
): string {
  const { basename } = facts.platform === "win32" ? win32 : posix;
  const versions = facts.removals.filter((r) => r.kind === "version").map((r) => basename(r.path));
  const removes = [
    ...programLines(
      facts,
      facts.removals.map((r) => r.path),
      versions,
      style,
    ),
    listed(["its service", ...entryWords(facts.desktopEntry !== undefined, facts.windowsEntries)]),
    ...(facts.windowsEntries.path
      ? ["the entry it added to your Path, unless another program is in that folder"]
      : []),
    "its entries and instruction blocks in your agent apps",
  ];
  return [
    `This removes ${PRODUCT_NAME}'s program from this account.`,
    "",
    ...rows(style, [
      ["Removes", removes],
      ["Ends", elsewhere],
      ["Keeps", keptLines(facts, style)],
    ]),
    "",
    "",
  ].join("\n");
}

/** After the uninstall: the result, then what was removed, ended and kept, and how to come back. */
export function uninstalledMessage(
  facts: UninstallFacts,
  done: UninstallDone,
  style: TerminalStyle,
): string {
  const entries = [
    ...(done.service ? ["its service"] : []),
    ...entryWords(done.removed.includes(facts.desktopEntry ?? "\0"), done.windowsEntries),
    ...(done.windowsEntries.path ? ["the entry it added to your Path"] : []),
  ];
  const partly = done.failed.some((f) => f.path.startsWith(facts.root));
  const removed = [
    ...programLines(facts, done.removed, [], style, partly),
    ...(entries.length === 0 ? [] : [listed(entries)]),
    ...(done.agents.removed.length === 0 ? [] : ["its entries in your agent apps"]),
    ...done.agents.removed.map(
      (h) =>
        `  ${h.app}${h.instance === undefined ? "" : ` (instance ${h.instance})`}, in ${style.dim(h.home)}`,
    ),
  ];
  const kept = [
    ...keptLines(facts, style),
    ...done.kept.map((path) => `${style.dim(path)}, which holds files the install did not place`),
    ...done.windowsEntries.kept,
    ...done.agents.kept.map((k) => `${k.what}, in ${style.dim(k.file)}: ${k.why}`),
  ];
  const left = [
    ...done.failed.map((f) => `${style.warn(f.path)}: ${failedWhy(f.code)}`),
    ...done.windowsEntries.failed.map(
      (entry) => `${style.warn(WINDOWS_ENTRY[entry] ?? entry)}: it could not be taken back`,
    ),
    ...done.running.map((name) => `${style.warn(name)}: its files go once it ends`),
  ];
  const whole = done.failed.length === 0 && done.windowsEntries.failed.length === 0;
  const result = whole
    ? `${style.done(`${PRODUCT_NAME}'s program is uninstalled`)}.`
    : `${style.warn(`${PRODUCT_NAME}'s program is not fully uninstalled`)}: remove what is left by hand.`;
  return [
    result,
    "",
    ...rows(style, [
      ["Removed", removed],
      ["Ended", done.ended],
      ["Left", left],
      ["Kept", kept],
      [
        "Reinstall",
        whole ? [`install ${PRODUCT_NAME} again, and your spaces are there as you left them`] : [],
      ],
    ]),
    "",
    "",
  ].join("\n");
}
