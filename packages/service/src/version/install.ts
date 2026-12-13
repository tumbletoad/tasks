// The switch of `ttasks install --finish`: an
// install script has verified a version and renamed it into `<root>/versions/<v>/`, and runs this
// through that version's own launcher. The CLI's `install` command first runs the self-test
// (doctor's integrity, runtime and candidate rows); only when every row passed does it call
// finishInstall, which
//   1. takes `<state>/update.lock`, so two installs or an update never switch at
//      once: the second stops with nothing changed,
//   2. finishes or rolls back an update that was interrupted (repair.ts), so an install never
//      switches under a journal that would later undo it,
//   3. over another version, writes an install's journal (journal.ts), so a cut from here on is
//      finished like a cut-off update and keeps the version before it as the way back,
//   4. points `current` at the version (switch.ts),
//   5. puts the stable command in place, in the command folder (folder.ts commandFolder): the
//      `ttasks` link (Linux, macOS), or copies of the version's `ttasks.exe` and `ttasksw.exe`
//      (Windows); for the daily install of a build with the window, also its launcher entry on
//      Linux (install/desktop.ts), on Windows its Start menu entry, PATH entry and Apps entry
//      (install/windows-entries.ts), and on macOS, once the rest is done, its app in
//      ~/Applications (install/mac-app.ts) and zsh's PATH line (install/zprofile.ts),
//   6. writes `<state>/install.json`: the method, the root, the install ID, the versions
//      installed, the version current named before, and what the installer created, so an
//      uninstall can remove exactly that; then the journal goes, and old versions (retire.ts).
// Two kinds of install: a separate one, whose root the launcher named in TTASKS_HOME and which
// holds home.marker, with nothing written outside it; and the account's daily install, rooted at
// `~/.local/share/ttasks`, with its command in `~/.local/bin` and its data in `~/.ttasks`.
import { existsSync, lstatSync, realpathSync, rmdirSync, rmSync } from "node:fs";
import { basename, dirname, join, win32 } from "node:path";
import { PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { ensurePrivateDir, judgePath } from "../hub/files.ts";
import { acquireLock, LockBusy } from "../hub/lock.ts";
import { placeDesktopEntry } from "../install/desktop.ts";
import { macAppPath, refreshCopy, versionApp, type Refreshed } from "../install/mac-app.ts";
import { addPathLine, type PathLine } from "../install/zprofile.ts";
import { runProcess } from "../install/process.ts";
import { RegExe } from "../install/registry.ts";
import {
  appWritesShortcut,
  placeWindowsEntries,
  windowsPlaces,
  type PlacedEntries,
  type WindowsEntryOptions,
} from "../install/windows-entries.ts";
import { system32 } from "../hub/identity.ts";
import { unsafeMessage, type UnsafeThing } from "../hub/permissions.ts";
import { readUmask, umaskRefusal, type UmaskRead } from "../hub/umask.ts";
import {
  canonicalStatePath,
  homeFolder,
  TTASKS_HOME,
  resolveLayout,
  type HostFacts,
  type Layout,
} from "../hub/paths.ts";
import {
  commandFolder,
  isVersionName,
  readVersionManifest,
  type VersionManifest,
} from "./folder.ts";
import { JOURNAL_FORMAT, removeJournal, writeJournal, type Journal } from "./journal.ts";
import { repairLocked } from "./repair.ts";
import { retireLocked } from "./retire.ts";
import {
  checkStable,
  currentFor,
  HOME_MARKER,
  InstallError,
  launcherChanges,
  placeStable,
  readCurrent,
  stableFiles,
  stablePlan,
  UPDATE_LOCK,
  writeCurrent,
  writeInstallRecord,
  type InstallRecord,
  type Undo,
} from "./switch.ts";

export { InstallError, type InstallRecord } from "./switch.ts";

/** What the install script may say it created in this run. */
export function scriptCreations(version: string): readonly string[] {
  return [".", "versions", `versions/${version}`, HOME_MARKER];
}

export interface InstallTarget {
  readonly root: string;
  readonly version: string;
  readonly manifest: VersionManifest;
  readonly layout: Layout;
}

const sameFolder = (a: string, b: string, platform: NodeJS.Platform): boolean => {
  try {
    const real = (p: string) => canonicalStatePath(realpathSync.native(p), platform);
    return real(a) === real(b);
  } catch {
    return false;
  }
};

/**
 * The install a version folder belongs to, checked: it sits in `<root>/versions/` under its own
 * version's name, and the launcher that started this process set TTASKS_HOME to that root, which
 * holds home.marker. Throws InstallError otherwise.
 */
export function installTarget(versionFolder: string, facts: HostFacts): InstallTarget {
  const refuse = (why: string) =>
    new InstallError(
      `${PRODUCT_ID} install --finish runs only from an install script, through the new version's own launcher: ${why}`,
      5,
    );
  const versions = dirname(versionFolder);
  if (basename(versions) !== "versions") throw refuse("this version is not in a versions folder.");
  const root = dirname(versions);
  let manifest: VersionManifest;
  try {
    manifest = readVersionManifest(versionFolder);
  } catch {
    throw refuse("this version's manifest.json cannot be read.");
  }
  if (basename(versionFolder) !== manifest.version) {
    throw refuse("the version folder's name is not its version.");
  }
  const layout = resolveLayout(facts);
  // A separate install: the launcher set TTASKS_HOME to its root, which holds home.marker. The
  // daily install: no TTASKS_HOME, and the root is the account's `~/.local/share/ttasks`.
  const marked = existsSync(join(root, HOME_MARKER));
  if (layout.home !== undefined && !marked) {
    throw refuse(`${TTASKS_HOME} is set, but this version's install root holds no home.marker.`);
  }
  if (layout.home === undefined && marked) {
    throw refuse(`this version's install root holds home.marker, but ${TTASKS_HOME} is not set.`);
  }
  if (!sameFolder(layout.root, root, facts.platform)) {
    throw refuse(
      layout.home === undefined
        ? `this version is not in ${layout.root}, where this account's install goes.`
        : `${TTASKS_HOME} is not this version's install root.`,
    );
  }
  return { root: layout.root, version: manifest.version, manifest, layout };
}

/** Why the state folder must be no one else's, after what is wrong with it (permissions.ts). */
const STATE_WHY = `Whoever can change it could change what ${PRODUCT_NAME} records and runs, so the install does not finish`;

/**
 * What `install --finish` refuses before its self-test writes anything: a umask
 * that takes away the person's own bits, or that cannot be read, and a state folder, or the `tmp`
 * in it where the self-test works, that another user can change. The install
 * scripts set their own umask (077) before they hand over, so only a run by other means can meet
 * the first. Throws InstallError (5) with the line a person reads, built in permissions.ts; changes
 * nothing. Windows has no umask, and its folders are doctor's to check.
 */
export function refuseBeforeFinish(
  target: InstallTarget,
  platform: NodeJS.Platform,
  umask: () => UmaskRead = () => readUmask(platform),
): void {
  const line = umaskRefusal(umask(), "the install does not finish");
  if (line !== undefined) throw new InstallError(line, 5);
  const state = target.layout.state;
  const failed: { thing: UnsafeThing; hidden: string[] }[] = [];
  for (const [dir, name] of [
    [state, "state folder"],
    [join(state, "tmp"), "temporary folder"],
  ] as const) {
    const named = `${PRODUCT_NAME}'s ${name}`;
    const judged = judgePath(dir, "folder", { followLink: true });
    if (judged === "unseen") {
      const parent = failed.at(-1);
      if (parent === undefined) {
        throw new InstallError(`${named} cannot be looked at, so the install does not finish.`, 5);
      }
      parent.hidden.push(named);
    } else if (judged !== undefined) {
      failed.push({ thing: { name: named, ...judged }, hidden: [] });
    }
  }
  if (failed.length > 0) {
    throw new InstallError(
      unsafeMessage(
        failed.map(({ thing, hidden }) =>
          hidden.length === 0 ? thing : { ...thing, hides: hidden.join(" and ") },
        ),
        STATE_WHY,
      ),
      5,
    );
  }
}

export interface FinishOptions {
  readonly versionFolder: string;
  readonly facts: HostFacts;
  /** What the install script created in this run, root-relative (scriptCreations). */
  readonly created?: readonly string[];
  /**
   * Whether this run of `install --finish` made `<state>`: its self-test runs first and works in
   * `<state>/tmp/`, so by the time finishInstall looks, the folder is there either way.
   */
  readonly stateCreated?: boolean;
  /**
   * The version this install's service answered with before the finish, if one runs: recorded as
   * seen working, so a later switch keeps it as the way back (switch.ts writeInstallRecord).
   */
  readonly seen?: string;
  /**
   * Tests only: runs once current and the stable command have changed, before install.json is
   * written, as a client starting the new stable command at that moment would.
   */
  readonly afterSwitch?: () => void | Promise<void>;
  /**
   * The per-user Windows install's entries (install/windows-entries.ts): their places and the
   * registry, the runner and the shortcut writer. Default: this user's own; tests pass their own.
   */
  readonly windows?: Omit<WindowsEntryOptions, "bin" | "root" | "env">;
  /**
   * Tests only: runs after each launcher of the stable command is put in place and after each step
   * of an undo, as a stable launcher started at that moment would (its sibling repair, launcher.c).
   */
  readonly afterStep?: () => void;
}

export interface Finished {
  readonly root: string;
  readonly version: string;
  readonly build: string;
  readonly installId: string;
  /** The stable command: `<root>/bin/ttasks`, or `<root>\bin\ttasks.exe`. */
  readonly command: string;
  readonly record: InstallRecord;
  /** No version was current before: this root's first install, not an update or a repair. */
  readonly first: boolean;
  /**
   * The daily macOS install of a build with the window: its app in ~/Applications (mac-app.ts),
   * what became of it, and of the PATH line (zprofile.ts).
   */
  readonly mac?: {
    readonly app: string;
    readonly copy: Refreshed["state"];
    readonly pathLine: PathLine;
  };
}

/**
 * Takes update.lock, finishes an interrupted update, switches current, puts the stable command in
 * place and writes install.json. Call it only after the version's self-test passed. Throws
 * InstallError, having changed nothing when the lock is held, the stable command or current is
 * not an install's, or `created` names something the script cannot create. A failure after the
 * switch puts current and the stable command back as they were before it throws; only a crash can
 * leave current switched, and the install scripts then keep the version folder that current names.
 */
/** This user's Start menu, registry and runner, and the window's executable as shortcut writer. */
async function realWindows(
  app: string,
  scratch: string,
): Promise<Omit<WindowsEntryOptions, "bin" | "root" | "env">> {
  const folder = system32();
  if (folder === undefined) throw new Error("Windows' System32 folder was not found");
  return {
    places: await windowsPlaces(runProcess),
    registry: new RegExe({ regExe: win32.join(folder, "reg.exe"), scratch, run: runProcess }),
    run: runProcess,
    writeShortcut: appWritesShortcut(app),
  };
}

/** The copy of the app in ~/Applications brought in line, and the PATH line. */
function macEntries(
  home: string,
  bin: string,
  state: string,
  versionFolder: string,
  facts: HostFacts,
): NonNullable<Finished["mac"]> {
  const copy = macAppPath(home);
  const refreshed = refreshCopy(copy, versionFolder, state);
  return {
    app: copy,
    copy: refreshed?.state ?? "foreign",
    pathLine: addPathLine(home, bin, facts.env),
  };
}

export async function finishInstall(options: FinishOptions): Promise<Finished> {
  const { facts } = options;
  const platform = facts.platform;
  const target = installTarget(options.versionFolder, facts);
  const allowed = scriptCreations(target.version);
  const fromScript = options.created ?? [];
  for (const path of fromScript) {
    if (!allowed.includes(path)) {
      throw new InstallError(`--created names something an install script does not create.`, 2);
    }
  }
  const state = target.layout.state;
  const stateExisted =
    options.stateCreated === undefined ? existsSync(state) : !options.stateCreated;
  // Judged again: the self-test ran in between, and update.lock and install.json go here.
  const judged = ensurePrivateDir(state, platform);
  if (judged !== undefined) {
    throw new InstallError(
      unsafeMessage([{ name: `${PRODUCT_NAME}'s state folder`, ...judged }], STATE_WHY),
      5,
    );
  }
  let lock;
  try {
    lock = await acquireLock(join(state, UPDATE_LOCK));
  } catch (error) {
    if (error instanceof LockBusy) {
      throw new InstallError(
        "Another install or update of this install is running. Nothing was changed: run the installer again once it has finished.",
        4,
      );
    }
    throw error;
  }
  try {
    // An update that was cut off is finished or rolled back first: switching under its
    // journal would let a later repair undo this install. One that can be neither (no complete
    // version on either side) is superseded by this complete, verified one: its journal goes once
    // this install has finished.
    let repair: ReturnType<typeof repairLocked>;
    try {
      repair = repairLocked({ root: target.root, state, platform });
    } catch (error) {
      throw new InstallError(
        `An update of this install was cut off, and finishing it failed (${(error as NodeJS.ErrnoException).code ?? "an error"}). Nothing was changed: run the installer again.`,
        1,
      );
    }
    const plan = stablePlan(target.root, options.versionFolder, platform);
    checkStable(plan);
    const before = readCurrent(target.root, platform);
    const previous =
      before.kind === "value"
        ? platform === "win32"
          ? before.value
          : basename(before.value)
        : undefined;
    // An install over another version is journalled like an update before current changes:
    // wherever it is cut off from here, whoever takes update.lock next (this installer run again,
    // an update, the running service) finishes it, and install.json then names the version before
    // it as the way back. A first install has no way back to keep, and a journal no repair could
    // finish stays as it is.
    const journal: Journal | undefined =
      previous !== undefined &&
      previous !== target.version &&
      isVersionName(previous) &&
      repair.kind !== "stuck"
        ? {
            format: JOURNAL_FORMAT,
            kind: "install",
            from: previous,
            to: target.version,
            phase: "staged",
            pid: process.pid,
            started_at: new Date().toISOString(),
            staging: null,
            // An install never restarts the service.
            service: false,
            tested: true,
            launchers: launcherChanges(target.root, options.versionFolder, platform),
          }
        : undefined;
    if (journal !== undefined) writeJournal(state, journal);
    // Right before the switch: a launcher that appears after it was put there by a stable
    // launcher's sibling repair (launcher.c, while a stuck update's journal is there), from the
    // version this install switches to.
    const stableBefore = stableFiles(plan);
    // From the switch on, all or nothing: a failure puts back current and the stable command, so
    // the install script can remove the new version and leave the previous install working.
    // current goes back first: from then on a stable launcher's sibling repair copies from the
    // version current named before, or with none from nothing, and never brings back a launcher
    // the undo removes.
    const putBackCurrent: Undo = {
      what: "current",
      run: () => {
        writeCurrent(target.root, before, platform);
      },
    };
    const undo: Undo[] = [];
    let placedEntries: PlacedEntries | undefined;
    try {
      writeCurrent(target.root, currentFor(target.version, platform), platform);
      const placed = placeStable(target.root, plan, undo, {
        before: stableBefore,
        ...(options.afterStep === undefined ? {} : { afterStep: options.afterStep }),
      });
      await options.afterSwitch?.();
      // The daily Linux install of a build with the window: its launcher entry, in the app grid.
      const command = plan[0]?.path ?? join(commandFolder(target.root), PRODUCT_ID);
      const entry =
        platform === "linux" &&
        target.layout.home === undefined &&
        existsSync(join(options.versionFolder, "app"))
          ? placeDesktopEntry(target.root, command)
          : [];
      // The per-user Windows install of a build with the window: its Start menu entry, PATH entry
      // and Apps entry. A failure, there or after, puts back what this run changed of them.
      const app = join(options.versionFolder, "app", `${PRODUCT_ID}-app.exe`);
      if (platform === "win32" && target.layout.home === undefined && existsSync(app)) {
        try {
          placedEntries = await placeWindowsEntries({
            ...(options.windows ?? (await realWindows(app, target.layout.tmp))),
            bin: commandFolder(target.root),
            root: target.root,
            env: facts.env,
          });
        } catch (error) {
          throw new InstallError(
            `The Start menu entry, the PATH entry or the Apps entry could not be written (${(error as Error).message}).`,
            1,
          );
        }
      }
      for (const path of [...entry].reverse()) {
        // The entry, then the applications folder when this finish made it and it is empty again.
        undo.push({
          what: path,
          run: () => {
            if (lstatSync(path).isDirectory()) rmdirSync(path);
            else rmSync(path, { force: true });
          },
        });
      }
      const record = writeInstallRecord(state, target.root, platform, {
        installed: target.version,
        created: [
          ...fromScript,
          // The daily install's state is the person's data folder's, which nothing removes.
          ...(stateExisted || target.layout.home === undefined ? [] : ["state"]),
          ...(before.kind === "none" ? ["current"] : []),
          ...placed,
          ...entry,
          ...(placedEntries?.created ?? []),
        ],
        seen: [options.seen],
        ...(previous !== undefined && previous !== target.version
          ? {
              switched: { from: previous, to: target.version },
              lastUpdate: {
                kind: "install",
                outcome: "completed",
                from: previous,
                to: target.version,
                at: new Date().toISOString(),
              },
            }
          : {}),
      });
      // Complete: the journal this run wrote, or one no repair could finish, is done with.
      removeJournal(state);
      await retireLocked({ root: target.root, state, platform });
      // The daily macOS install of a build with the window: its app in ~/Applications, and the
      // command on zsh's PATH. Neither is needed for the install to work, so neither undoes it.
      const mac =
        platform === "darwin" &&
        target.layout.home === undefined &&
        existsSync(versionApp(options.versionFolder))
          ? macEntries(homeFolder(facts), target.layout.bin, state, options.versionFolder, facts)
          : undefined;
      return {
        root: target.root,
        version: target.version,
        build: target.manifest.build,
        installId: record.install_id,
        command: plan[0]?.path ?? join(commandFolder(target.root), PRODUCT_ID),
        record,
        first: before.kind === "none",
        ...(mac === undefined ? {} : { mac }),
      };
    } catch (error) {
      const left: string[] = (await placedEntries?.undo()) ?? [];
      for (const step of [putBackCurrent, ...undo.reverse()]) {
        try {
          step.run();
          options.afterStep?.();
        } catch (undoError) {
          left.push(`${step.what}: ${(undoError as NodeJS.ErrnoException).code ?? "an error"}`);
        }
      }
      // All put back: nothing is left to finish. Otherwise the journal stays, and the next run
      // takes the install the rest of the way back.
      if (journal !== undefined && left.length === 0) removeJournal(state);
      const why =
        error instanceof InstallError ? error.message : (error as Error).message || "an error";
      throw new InstallError(
        left.length === 0
          ? `The install did not finish (${why}). current and the stable command were put back as they were.`
          : `The install did not finish (${why}), and these could not be put back as they were: ${left.join("; ")}. Run the installer again.`,
        error instanceof InstallError ? error.exitCode : 1,
      );
    }
  } finally {
    lock.release();
  }
}
