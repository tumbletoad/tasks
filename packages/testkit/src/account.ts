// A throwaway account for a test that installs "for this account" (the daily Linux install, its
// uninstall): the account's home in passwd, which TTasks and the installer both read, is a folder
// of the test's own for the test's processes only (nss_wrapper's LD_PRELOAD with a passwd and a
// group file of one line each), with HOME and the XDG folders there, and a stand-in `systemctl`
// first on PATH that records its arguments, answers that there is no user manager, and changes
// nothing. So such a test never places a file in the person's home and never reaches their user
// manager. Tests only.
//
// The account is proven, never assumed: the installer's own lookup (`getent passwd <uid>`), run in
// the account's environment, must answer with its home. Without nss_wrapper it cannot, and a test
// that needs the account is skipped (THROWAWAY_MISSING says why) unless TTASKS_REQUIRE_THROWAWAY
// is 1, as in CI, where it fails.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { delimiter, join } from "node:path";
import { TEST_HOME } from "./scratch-home.ts";

const NSS_WRAPPER = [
  "/usr/lib/x86_64-linux-gnu/libnss_wrapper.so",
  "/usr/lib/aarch64-linux-gnu/libnss_wrapper.so",
  "/usr/lib64/libnss_wrapper.so",
  "/usr/lib/libnss_wrapper.so",
];

/** Why a test that needs a throwaway account was skipped. */
const THROWAWAY_MISSING =
  "skipped: a throwaway account needs nss_wrapper's libnss_wrapper.so (Debian, Ubuntu: libnss-wrapper)";

/** nss_wrapper's library on this machine, or undefined (and always on Windows and macOS). */
function nssWrapper(): string | undefined {
  if (process.platform !== "linux") return undefined;
  return NSS_WRAPPER.find((path) => existsSync(path));
}

/** This account's home as the installer looks it up, in `env` added to this process's. */
export function accountHomeIn(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const uid = process.getuid?.();
  if (uid === undefined) return undefined;
  const result = spawnSync("getent", ["passwd", String(uid)], {
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  const home = result.status === 0 ? result.stdout.trim().split(":")[5] : undefined;
  return home === undefined || home === "" ? undefined : home;
}

export interface ThrowawayAccount {
  /** The account's home as its processes see it. */
  readonly home: string;
  /** The environment of its processes: add it to a child's. */
  readonly env: Readonly<Record<string, string>>;
  /** Where the stand-in systemctl writes each call's arguments, one line each. */
  readonly systemctlLog: string;
}

/**
 * A throwaway account in `dir` (made if missing), whose home is `home` when given (it must be
 * inside a folder this user may write) or `<dir>/home`. Undefined when the account's lookup does
 * not answer with that home (no nss_wrapper).
 */
export function throwawayAccount(
  dir: string,
  home = join(dir, "home"),
): ThrowawayAccount | undefined {
  const library = nssWrapper();
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  if (library === undefined || uid === undefined || gid === undefined) return undefined;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const group = spawnSync("id", ["-gn"], { encoding: "utf8" }).stdout.trim() || "users";
  const user = userInfo().username;
  const passwd = join(dir, "passwd");
  const groups = join(dir, "group");
  writeFileSync(passwd, `${user}:x:${String(uid)}:${String(gid)}:throwaway:${home}:/bin/sh\n`);
  writeFileSync(groups, `${group}:x:${String(gid)}:\n`);
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const systemctlLog = join(dir, "systemctl.log");
  // No user manager answers (`show`, as TTasks asks, fails), so nothing pretends a unit runs:
  // TTasks then starts its service by hand, as on a machine without one. Every call is recorded.
  writeFileSync(
    join(bin, "systemctl"),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${systemctlLog}'\ncase " $* " in *" show "* | *" show-environment "*) exit 1 ;; esac\nexit 0\n`,
    { mode: 0o755 },
  );
  const env = {
    // The product's home is the account's: `home`, as the account database answers.
    [TEST_HOME]: home,
    LD_PRELOAD: library,
    NSS_WRAPPER_PASSWD: passwd,
    NSS_WRAPPER_GROUP: groups,
    HOME: home,
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_STATE_HOME: join(home, ".local", "state"),
    XDG_CACHE_HOME: join(home, ".cache"),
    PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
  };
  return accountHomeIn(env) === home ? { home, systemctlLog, env } : undefined;
}

/**
 * A throwaway account in `dir`, proven; when it cannot be made (no nss_wrapper), the test is
 * skipped through `skip` with THROWAWAY_MISSING, unless TTASKS_REQUIRE_THROWAWAY is 1 (CI): then
 * it fails.
 */
export function throwawayAccountOrSkip(
  dir: string,
  skip: (note?: string) => void,
  home?: string,
): ThrowawayAccount {
  const account = throwawayAccount(dir, home);
  if (account !== undefined) return account;
  if (process.env["TTASKS_REQUIRE_THROWAWAY"] !== "1") skip(THROWAWAY_MISSING);
  throw new Error(THROWAWAY_MISSING);
}
