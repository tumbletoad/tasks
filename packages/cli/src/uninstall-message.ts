// What `ttasks uninstall` says, the install's message's sibling (install.ts): before the question,
// what goes, what is ended and what stays; after it, the result first and one aligned row each for
// what was removed, what was ended, what stays and how to come back.
import { posix, win32 } from "node:path";
import { CLI_NAME, FOLDER_MARKER, PRODUCT_NAME } from "@ttasks/brand";
import { labelledRows, wrapLine, type TerminalStyle } from "@ttasks/brand/terminal";
import { shownPaths } from "@ttasks/service/paths";
import type { Deleted, DeletionPlan } from "@ttasks/service/version-uninstall";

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
  /** The backups folder; undefined while there is none. */
  readonly backups: string | undefined;
  /** This install has a service entry of its own. */
  readonly service: boolean;
  /** Setup wrote an entry or an instruction block into an agent app. */
  readonly agents: boolean;
  /** The person's home folder, shown as `~`; undefined when it cannot be read. */
  readonly home: string | undefined;
  /** The daily macOS install: its app in ~/Applications and the PATH line (uninstall.ts MacFacts). */
  readonly mac?: {
    readonly app: string;
    readonly own: boolean;
    readonly present: boolean;
    readonly pathLine: boolean;
  };
  /** `--delete-settings` or `--delete-data`: what it deletes, keeps and leaves. */
  readonly deletion?: DeletionPlan;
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
  /** `--delete-settings` or `--delete-data`: each path that went. */
  readonly deleted?: readonly string[];
  /** macOS: what became of the app in ~/Applications, and whether the PATH line went. */
  readonly mac?: { readonly app: "removed" | "absent" | "foreign"; readonly pathLine: boolean };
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

/** Rows as the person reads them: each path with the home as `~`, wrapped as `style` lays out. */
function rows(
  style: TerminalStyle,
  platform: NodeJS.Platform,
  home: string | undefined,
  list: readonly (readonly [string, readonly string[]])[],
): string[] {
  return labelledRows(
    style,
    list.map(([label, lines]) => [label, lines.map((line) => shownPaths(platform, home, line))]),
  );
}

/** "a", "a and b", "a, b and c". */
const listed = (items: readonly string[]): string =>
  items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;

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

const unprovenLines = (facts: UninstallFacts, style: TerminalStyle): string[] => [
  ...(facts.mac?.present === true && !facts.mac.own
    ? [`${style.dim(facts.mac.app)}, which is not the app this install put there, or was changed`]
    : []),
  ...facts.unproven.map(
    (u) => `${style.dim(u.path)}, which it cannot prove it installed: ${u.why}`,
  ),
];

/** macOS: the app in ~/Applications and the PATH line, as they go. */
const macLines = (
  mac: { readonly app: string } | undefined,
  app: boolean,
  pathLine: boolean,
  style: TerminalStyle,
): string[] => [
  ...(mac !== undefined && app ? [`the ${PRODUCT_NAME} app, in ${style.dim(mac.app)}`] : []),
  ...(pathLine ? [`the PATH line it added, in ${style.dim("~/.zprofile")}`] : []),
];

const backupsLines = (facts: UninstallFacts, style: TerminalStyle): string[] =>
  facts.backups === undefined ? [] : [`the backups of your spaces, in ${style.dim(facts.backups)}`];

/** Whether the data folder stays whole: no deletion, or one that is not this install's to make. */
const keepsData = (facts: UninstallFacts): boolean =>
  facts.deletion === undefined || !facts.deletion.own;

/** What stays of the person's: the data and the backups, or what a deletion keeps. */
function keptLines(facts: UninstallFacts, style: TerminalStyle): string[] {
  const d = facts.deletion;
  if (d === undefined || !d.own) {
    return [
      `your data, in ${style.dim(facts.data)}`,
      ...backupsLines(facts, style),
      ...unprovenLines(facts, style),
    ];
  }
  if (d.what === "data") return unprovenLines(facts, style);
  return [
    ...d.spaces.map((s) => `the space ${s.name}, in ${style.dim(s.folder)}`),
    // A new install offers only the spaces in `spaces/`.
    ...d.elsewhere.map(
      (s) =>
        `the space ${s.name}, in ${style.dim(s.folder)}: after a new install, open it again from its folder`,
    ),
    ...backupsLines(facts, style),
    ...(d.identity === undefined
      ? []
      : [
          `this computer's identity, in ${style.dim(d.identity)}: with it a new install works in your spaces again`,
        ]),
    ...(d.skills === undefined ? [] : [`your skills, in ${style.dim(d.skills)}`]),
    ...d.workdirs.map((w) => `${style.dim(w)}: what an agent made there outside a project folder`),
    ...unprovenLines(facts, style),
  ];
}

const FOLDER_WORDS: Readonly<Record<string, string>> = {
  config: "your settings and the list of your spaces",
  cache: "the cache",
  skills: "your skills",
  state: "what TTasks keeps about this computer (access, pairings, the window, logs)",
};

/**
 * A line of what a deletion takes, and the path whose deletion it says. `whole`: only that path's
 * own deletion says it, not a part of it.
 */
interface Going {
  readonly path: string;
  readonly text: string;
  readonly whole?: boolean;
}

const MARKERS = "\0markers";

/** What a deletion takes, in its order. */
function goingOf(d: DeletionPlan, style: TerminalStyle): Going[] {
  const data = d.what === "data";
  return [
    ...(data
      ? d.spaces.flatMap((s) => {
          const copy = d.elsewhere.find((e) => e.id === s.id);
          return [
            {
              path: s.folder,
              text: `the space ${s.name}, in ${style.dim(s.folder)}${copy === undefined ? "" : `: its backups stay with its copy in ${style.dim(copy.folder)}`}`,
              whole: true,
            },
            ...(s.backups === undefined
              ? []
              : [
                  {
                    path: s.backups,
                    text: `the backups of ${s.name}, in ${style.dim(s.backups)}`,
                    whole: true,
                  },
                ]),
          ];
        })
      : []),
    ...(data && d.spaces.some((s) => s.id !== undefined)
      ? [
          {
            path: MARKERS,
            text: "the markers TTasks put in these spaces' project folders, where no other space uses one",
          },
        ]
      : []),
    ...d.folders.map((f) => ({
      path: f.path,
      text: `${FOLDER_WORDS[f.name] ?? f.name}, in ${style.dim(f.path)}`,
    })),
  ];
}

/** Of what a deletion planned, what went: a path that went, or, for a folder, anything in it. */
function wentOf(going: readonly Going[], deleted: readonly string[], platform: string): string[] {
  const { basename, sep } = platform === "win32" ? win32 : posix;
  return going
    .filter((g) =>
      g.path === MARKERS
        ? deleted.some((p) => basename(p) === FOLDER_MARKER)
        : deleted.some(
            (p) => p === g.path || (g.whole !== true && p.startsWith(`${g.path}${sep}`)),
          ),
    )
    .map((g) => g.text);
}

/** What a deletion does not take, each with why or what to do. */
function leavesLines(d: DeletionPlan, style: TerminalStyle): string[] {
  const data = d.what === "data";
  return [
    ...(data
      ? d.elsewhere.map(
          (s) =>
            `the space ${s.name}, in ${style.dim(s.folder)}, and its backups: after a new install, open it again from its folder`,
        )
      : []),
    ...d.chosen.map(
      (c) =>
        `${c.name === undefined ? "a backups folder set by hand" : `the backups folder set by hand for ${c.name}`}, ${style.dim(c.dir)}: ${data ? "what is in it stays" : `it stays, and ${PRODUCT_NAME} forgets this setting`}`,
    ),
    ...(d.backupsLeft && d.backups !== undefined
      ? [`what else is in ${style.dim(d.backups)}: backups of spaces this does not delete`]
      : []),
    ...d.strangers.map((path) => `${style.dim(path)}, which is not ${PRODUCT_NAME}'s`),
    ...d.links.map(
      (l) =>
        `${style.dim(l.target)}, where the link ${style.dim(l.path)} leads: the link goes, and this stays`,
    ),
    ...(d.unreadable === undefined
      ? []
      : [
          `${style.dim(d.unreadable)} cannot be read, so a space outside ${style.dim(d.spacesFolder)} is not named here; nothing of it is deleted`,
        ]),
    ...(d.pairings.t3 ? ["T3 Code's record of the pairing: remove TTasks there"] : []),
    ...(d.pairings.phone
      ? ["a paired phone's record of this computer: remove it in the phone app"]
      : []),
  ];
}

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
    ...macLines(facts.mac, facts.mac?.own === true, facts.mac?.pathLine === true, style),
    ...[
      listed([
        ...(facts.service ? ["its service"] : []),
        ...entryWords(facts.desktopEntry !== undefined, facts.windowsEntries),
      ]),
    ].filter((line) => line !== ""),
    ...(facts.windowsEntries.path
      ? ["the entry it added to your Path, unless another program is in that folder"]
      : []),
    ...(facts.agents ? ["its entries and instruction blocks in your agent apps"] : []),
  ];
  const d = facts.deletion;
  const deleting = d?.own === true;
  const headline = !deleting
    ? `This removes ${PRODUCT_NAME}'s program from this account.`
    : d.what === "data"
      ? `This removes ${PRODUCT_NAME}'s program from this account, and deletes your data.`
      : `This removes ${PRODUCT_NAME}'s program from this account, and deletes its settings.`;
  return [
    headline,
    "",
    ...rows(style, facts.platform, facts.home, [
      ["Removes", removes],
      ["Ends", elsewhere],
      ["Deletes", deleting ? goingOf(d, style).map((g) => g.text) : []],
      [
        "Look in",
        deleting && d.what === "data"
          ? d.workdirs.map(
              (w) =>
                `${style.dim(w)}: what an agent made there outside a project folder may be its only copy`,
            )
          : [],
      ],
      ["Keeps", keptLines(facts, style)],
      ["Leaves", deleting ? leavesLines(d, style) : []],
    ]),
    "",
    ...(d === undefined
      ? []
      : deleting
        ? [
            style.warn("Everything in the folders under Deletes goes, and cannot be brought back."),
            "",
          ]
        : [
            ...wrapLine(
              style,
              "",
              "",
              shownPaths(
                facts.platform,
                facts.home,
                `${style.dim(d.home)} was a folder before ${PRODUCT_NAME} was installed in it, so nothing in it is deleted: delete what you want gone yourself.`,
              ),
            ),
            "",
          ]),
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
    ...macLines(facts.mac, done.mac?.app === "removed", done.mac?.pathLine === true, style),
    ...(entries.length === 0 ? [] : [listed(entries)]),
    ...(done.agents.removed.length === 0 ? [] : ["its entries in your agent apps"]),
    ...done.agents.removed.map(
      (h) =>
        `  ${h.app}${h.instance === undefined ? "" : ` (instance ${h.instance})`}, in ${style.dim(h.home)}`,
    ),
  ];
  const kept = [
    ...keptLines(facts, style),
    ...done.kept
      // A separate install's root is its data folder: the row above names it already.
      .filter((path) => !(path === facts.data && keepsData(facts)))
      .map((path) => `${style.dim(path)}, which holds files the install did not place`),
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
  const d = facts.deletion?.own === true ? facts.deletion : undefined;
  const result = whole
    ? `${style.done(`${PRODUCT_NAME}'s program is uninstalled`)}${d === undefined ? "" : d.what === "data" ? ", and your data is deleted" : ", and its settings are deleted"}.`
    : `${style.warn(`${PRODUCT_NAME}'s program is not fully uninstalled`)}: remove what is left by hand.`;
  const reinstall =
    d === undefined
      ? `install ${PRODUCT_NAME} again, and your spaces are there as you left them`
      : d.what === "data"
        ? `install ${PRODUCT_NAME} again to start afresh`
        : `install ${PRODUCT_NAME} again: its welcome offers the spaces in ${style.dim(d.spacesFolder)}${d.elsewhere.length === 0 ? "" : "; for a space elsewhere, choose I already have a space"}`;
  return [
    result,
    "",
    ...rows(style, facts.platform, facts.home, [
      ["Removed", removed],
      ["Ended", done.ended],
      [
        "Deleted",
        d === undefined ? [] : wentOf(goingOf(d, style), done.deleted ?? [], facts.platform),
      ],
      ["Left", left],
      ["Kept", kept],
      ["Leaves", d === undefined ? [] : leavesLines(d, style)],
      ["Reinstall", whole ? [reinstall] : []],
    ]),
    "",
    "",
  ].join("\n");
}

/**
 * A deletion that stopped at its first failure, before the program went: what went, the path that
 * may be partly gone, and that running the uninstall again goes on where it stopped.
 */
export function deletionStoppedMessage(
  plan: DeletionPlan,
  deleted: Deleted & { readonly failed: NonNullable<Deleted["failed"]> },
  flag: string,
  platform: NodeJS.Platform,
  home: string | undefined,
  style: TerminalStyle,
): string {
  const { path, code } = deleted.failed;
  const { sep } = platform === "win32" ? win32 : posix;
  const fold = (p: string) => (platform === "linux" ? p : p.toLowerCase());
  const space = plan.spaces.find(
    (s) => fold(path) === fold(s.folder) || fold(path).startsWith(fold(`${s.folder}${sep}`)),
  );
  const at = `${style.warn(path)}: ${failedWhy(code)}`;
  return [
    `${style.warn(`${PRODUCT_NAME} is not uninstalled`)}: deleting stopped, and the program stays.`,
    "",
    ...rows(style, platform, home, [
      ["Deleted", wentOf(goingOf(plan, style), deleted.deleted, platform)],
      [
        "Stopped",
        [
          space === undefined
            ? `${at}; it may be partly gone`
            : `the space ${space.name}, in ${style.dim(space.folder)}, at ${at}; the space may be partly gone`,
        ],
      ],
      ["Left", ["the rest of what was listed to delete, and the program"]],
      [
        "Go on",
        [`fix what is named, then run ${style.command(`${CLI_NAME} uninstall ${flag}`)} again`],
      ],
    ]),
    "",
    "",
  ].join("\n");
}
