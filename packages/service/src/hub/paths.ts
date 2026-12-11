// Machine-local locations and the install ID that namespaces them.
//
// Three places per machine, the same on every OS:
// - the person's data and configuration in `~/.ttasks/` (`%USERPROFILE%\.ttasks\`): `config/`,
//   `state/`, `cache/` and `spaces/`. Removing or updating the program never touches it.
// - the spaces' backups beside it, in `~/.ttasks-backups/<space ID>/`, so that removing the data
//   folder never takes a space and its backups together.
// - the program in `~/.local/share/ttasks/` (`versions/` and `current`), with the command in
//   `~/.local/bin/` (on Windows the same two under %USERPROFILE%).
//
// The rules that matter:
// - Home comes from the account, not the environment: the passwd entry on Linux and macOS, so a
//   snap or Flatpak parent that sets HOME to a private folder still finds the same state folder.
//   Windows uses %USERPROFILE%, which packaged processes see unchanged. AppData is never used.
//   TTASKS_TEST_HOME, when set, is the home on every OS in a build that is not a release: the tests
//   give everything they start a scratch one. A release reads no such variable.
// - XDG_CONFIG_HOME, XDG_STATE_HOME, XDG_CACHE_HOME and XDG_RUNTIME_DIR are never read. The
//   runtime folder comes from the UID.
// - TTASKS_HOME puts the whole install, program and data, under one folder (a test install, D18).
// - Every name derives from the product constants (packages/brand).
//
// The functions here are pure over HostFacts, so every OS's layout is testable on every OS: they
// join paths with the target OS's own rules (path.win32 or path.posix).
import { createHash } from "node:crypto";
import { userInfo } from "node:os";
import { posix, win32 } from "node:path";
import { MAX_SOCKET_PATH_BYTES } from "@ttasks/bridge/protocol";
import { DATA_FOLDER, envVar, PRODUCT_ID, SKILLS_FOLDER, SPACES_FOLDER } from "@ttasks/brand";
/**
 * The ID alphabet (Crockford's base32, lower case): storage's ID_ALPHABET, which paths.test.ts
 * holds this equal to. Kept here so the CLI finds the service without loading storage.
 */
export const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

/** The service's files in `<state>` that clients read. */
export const SERVICE_JSON = "service.json";
export const IPC_KEY = "ipc.key";

/** What the layout depends on. Read once from the process by hostFacts(). */
export interface HostFacts {
  readonly platform: NodeJS.Platform;
  /**
   * The environment. Only TTASKS_TEST_HOME (not in a release), USERPROFILE (Windows), HOME (a last
   * resort) and TTASKS_HOME are read.
   */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The account's home folder from the OS user database (os.userInfo()), when it has one. */
  readonly accountHome: string | undefined;
  /** The user's UID on Linux and macOS. */
  readonly uid: number | undefined;
}

export function hostFacts(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
): HostFacts {
  let accountHome: string | undefined;
  try {
    accountHome = userInfo().homedir;
  } catch {
    // No entry in the user database (some containers): HOME is the last resort below.
  }
  return { platform, env, accountHome, uid: process.getuid?.() };
}

/** The folders of one install. All absolute. */
export interface Layout {
  readonly platform: NodeJS.Platform;
  /** `<root>`: the program's install root, with `versions/` and `current`. */
  readonly root: string;
  /** The folder of the command: `ttasks` (a link) on Linux and macOS, the stable launchers on Windows. */
  readonly bin: string;
  /** The person's data and configuration. No command removes anything in it unasked. */
  readonly data: string;
  readonly config: string;
  readonly state: string;
  readonly cache: string;
  readonly logs: string;
  readonly crash: string;
  readonly tmp: string;
  /** The launches' TTasks-owned work folders. */
  readonly workdirs: string;
  /** The folder a new space goes into by default: `<data>/spaces/<slug>`. */
  readonly spaces: string;
  /** The person's skills: `<data>/skills/<name>/SKILL.md`. */
  readonly skills: string;
  /** The spaces' backups, beside `data` and never inside it: `<data>-backups/<space ID>`. */
  readonly backups: string;
  /** TTASKS_HOME when this is a separate install, else undefined. */
  readonly home: string | undefined;
}

/** The file in a TTASKS_HOME install's root that makes the launchers set TTASKS_HOME. */
export const HOME_MARKER = "home.marker";

/** A layout that cannot be resolved: no home folder, or a TTASKS_HOME that is not absolute. */
export class LayoutError extends Error {
  override readonly name = "LayoutError";
}

export const TTASKS_HOME = envVar("HOME");

const pathFor = (platform: NodeJS.Platform) => (platform === "win32" ? win32 : posix);

/** The text of an environment variable, or undefined when it is unset or empty. */
const envText = (facts: HostFacts, name: string): string | undefined => {
  const value = facts.env[name];
  return value === undefined || value === "" ? undefined : value;
};

/** A path as the person reads it: the home folder as `~`. */
export function shownPath(
  platform: NodeJS.Platform,
  home: string | undefined,
  path: string,
): string {
  if (home === undefined || home === "") return path;
  const p = pathFor(platform);
  const relative = p.relative(home, path);
  if (relative === "") return "~";
  if (relative.startsWith("..") || p.isAbsolute(relative)) return path;
  return `~${p.sep}${relative}`;
}

/**
 * A line as the person reads it: every path in it below the home folder, and the home itself, with
 * the home as `~`. A home that is the root folder stays as it is.
 */
export function shownPaths(
  platform: NodeJS.Platform,
  home: string | undefined,
  text: string,
): string {
  const p = pathFor(platform);
  const base = home === undefined ? "" : p.resolve(home);
  if (base === "" || base === p.parse(base).root) return text;
  const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The home, where a separator, a space, punctuation, a colour code or the end follows it.
  const at = new RegExp(
    `${escaped(base)}(?=${escaped(p.sep)}|[\\s,:;)'"\\u001b]|\\.(?:\\s|$)|$)`,
    platform === "win32" ? "gi" : "g",
  );
  return text.replace(at, "~");
}

/**
 * The home a test gives in place of the account's. A release's bundle has this read removed
 * (scripts/build/bundle.ts noTestHome), so no variable in a person's shell moves their data.
 */
const testHome = (facts: HostFacts): string | undefined => envText(facts, envVar("TEST_HOME"));

/** The user's home folder. */
export function homeFolder(facts: HostFacts): string {
  const path = pathFor(facts.platform);
  const candidates = [
    testHome(facts),
    ...(facts.platform === "win32"
      ? [envText(facts, "USERPROFILE"), facts.accountHome]
      : [facts.accountHome, envText(facts, "HOME")]),
  ];
  const home = candidates.find((value) => value !== undefined && path.isAbsolute(value));
  if (home === undefined) throw new LayoutError("No home folder for this account");
  return path.resolve(home);
}

/**
 * The folders of this install: the program in
 * `~/.local/share/ttasks`, the command in `~/.local/bin`, the data in `~/.ttasks`, on every OS. A
 * TTASKS_HOME install keeps all three in its one root: `<root>/bin` and the data folders beside
 * `versions/` and `current`.
 */
export function resolveLayout(facts: HostFacts): Layout {
  const path = pathFor(facts.platform);
  const separate = envText(facts, TTASKS_HOME);
  if (separate !== undefined && !path.isAbsolute(separate)) {
    throw new LayoutError(`${TTASKS_HOME} must be an absolute path`);
  }
  let root: string;
  let bin: string;
  let data: string;
  if (separate !== undefined) {
    root = path.resolve(separate);
    bin = path.join(root, "bin");
    data = root;
  } else {
    const home = homeFolder(facts);
    root = path.join(home, ".local", "share", PRODUCT_ID);
    bin = path.join(home, ".local", "bin");
    data = path.join(home, DATA_FOLDER);
  }
  const state = path.join(data, "state");
  return {
    platform: facts.platform,
    root,
    bin,
    data,
    config: path.join(data, "config"),
    state,
    cache: path.join(data, "cache"),
    logs: path.join(state, "logs"),
    crash: path.join(state, "crash"),
    tmp: path.join(state, "tmp"),
    workdirs: path.join(state, "workdirs"),
    spaces: path.join(data, SPACES_FOLDER),
    skills: path.join(data, SKILLS_FOLDER),
    backups: path.join(path.dirname(data), `${path.basename(data)}-backups`),
    home: separate === undefined ? undefined : root,
  };
}

/** Where a new space goes unless the person picks a folder: `<spaces>/<the name in lower case>`. */
export function defaultSpaceFolder(
  layout: Pick<Layout, "platform" | "spaces">,
  name: string,
): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return pathFor(layout.platform).join(layout.spaces, slug === "" ? "space" : slug);
}

// ---------------------------------------------------------------------------------------------
// The install ID

/** Characters in an install ID: 10 base32 characters, 50 bits of the hash. */
const INSTALL_ID_LENGTH = 10;

const INSTALL_ID = new RegExp(`^[${ID_ALPHABET}]{${String(INSTALL_ID_LENGTH)}}$`);

export const isInstallId = (value: unknown): value is string =>
  typeof value === "string" && INSTALL_ID.test(value);

/**
 * The canonical form of a state path that the OS has already resolved (`fs.realpathSync.native`):
 * no trailing separator, and on Windows case-folded, so every spelling of one folder gives one ID.
 */
export function canonicalStatePath(resolved: string, platform: NodeJS.Platform): string {
  const path = pathFor(platform);
  let text = path.normalize(resolved);
  const root = path.parse(text).root;
  while (text.length > root.length && (text.endsWith(path.sep) || text.endsWith("/"))) {
    text = text.slice(0, -1);
  }
  return platform === "win32" ? text.toLowerCase() : text;
}

/**
 * The install ID: the first 10 characters of the lowercase, unpadded base32 of SHA-256 over
 * "ttasks-install\n" and the canonical state path. The alphabet is the ID alphabet (Crockford's,
 * lowercase), as in `q7mw2c4k9x`, so an install ID reads like TTasks's other IDs.
 */
export function installId(canonicalState: string): string {
  const digest = createHash("sha256").update(`${PRODUCT_ID}-install\n${canonicalState}`).digest();
  // The first 50 bits, most significant first: 7 bytes hold 56 of them.
  let bits = 0n;
  for (const byte of digest.subarray(0, 7)) bits = (bits << 8n) | BigInt(byte);
  bits >>= 6n;
  let id = "";
  for (let i = INSTALL_ID_LENGTH - 1; i >= 0; i -= 1) {
    id += ID_ALPHABET.charAt(Number((bits >> BigInt(5 * i)) & 31n));
  }
  return id;
}

// ---------------------------------------------------------------------------------------------
// Names the install ID gives: the runtime folder, the socket or pipe, the launch folders

/** The longest Unix socket path in bytes: ttasks-local/1's bound, which its serve refuses past. */
export { MAX_SOCKET_PATH_BYTES };

const SOCKET_FILE = `${PRODUCT_ID}.sock`;

type UnixEndpointPlan = {
  readonly kind: "unix";
  /** The 0700 folder that holds the socket. */
  readonly dir: string;
  readonly path: string;
  /** `run-user`: the per-user runtime folder named with the install ID. `state`: `<state>/run/`. */
  readonly runtime: "run-user" | "state";
};

export type PipeEndpointPlan = {
  readonly kind: "pipe";
  /** `\\.\pipe\ttasks-<install-id>-`: the instance ID, new at every start, completes the name. */
  readonly prefix: string;
};

export interface RuntimeNames {
  readonly endpoint: UnixEndpointPlan | PipeEndpointPlan;
  /** The launch folders. */
  readonly launch: string;
  /** Linux: `/run/user/<uid>/ttasks-<install-id>/` when the per-user runtime folder is usable. */
  readonly runtimeDir: string | undefined;
}

/** The per-user runtime folders: `/run/user`. Tests pass another. */
export const RUN_USER_BASE = "/run/user";

/**
 * The runtime names of one install. On Linux the per-user runtime folder is
 * `<base>/<uid>`, never XDG_RUNTIME_DIR, and it is used only when `usable` says it is a private
 * folder of this user. Otherwise the socket and the launch folders go under `<state>`.
 */
export function runtimeNames(
  layout: Layout,
  id: string,
  facts: Pick<HostFacts, "platform" | "uid">,
  usable: (dir: string) => boolean,
  runUserBase: string = RUN_USER_BASE,
): RuntimeNames {
  if (!isInstallId(id)) throw new LayoutError("Invalid install ID");
  if (facts.platform === "win32") {
    return {
      endpoint: { kind: "pipe", prefix: `\\\\.\\pipe\\${PRODUCT_ID}-${id}-` },
      launch: win32.join(layout.state, "launch"),
      runtimeDir: undefined,
    };
  }
  const userDir =
    facts.platform === "linux" && facts.uid !== undefined
      ? posix.join(runUserBase, String(facts.uid))
      : undefined;
  if (userDir !== undefined && usable(userDir)) {
    const runtimeDir = posix.join(userDir, `${PRODUCT_ID}-${id}`);
    return {
      endpoint: {
        kind: "unix",
        dir: runtimeDir,
        path: posix.join(runtimeDir, SOCKET_FILE),
        runtime: "run-user",
      },
      launch: posix.join(runtimeDir, "launch"),
      runtimeDir,
    };
  }
  const dir = posix.join(layout.state, "run");
  return {
    endpoint: { kind: "unix", dir, path: posix.join(dir, SOCKET_FILE), runtime: "state" },
    launch: posix.join(layout.state, "launch"),
    runtimeDir: undefined,
  };
}

/** The pipe name for one start: the install ID, then the instance ID. */
export const pipeName = (plan: PipeEndpointPlan, instance: string): string =>
  `${plan.prefix}${instance}`;
