// A throwaway account for a test that installs "for this account" (the daily Linux install, its
// uninstall): the account's home in passwd, which TTasks and the installer both read, is a folder
// of the test's own for the test's processes only (nss_wrapper's LD_PRELOAD with a passwd and a
// group file of one line each), with HOME and the XDG folders there, and a stand-in `systemctl`
// first on PATH that records its arguments, answers that there is no user manager, and changes
// nothing. So such a test never places a file in the person's home and never reaches their user
// manager. Tests only.
//
// It needs nss_wrapper (Debian and Ubuntu: libnss-wrapper; CI installs it). Without it there is
// no throwaway account, and a test that needs one does not run.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { delimiter, join } from "node:path";

const NSS_WRAPPER = [
  "/usr/lib/x86_64-linux-gnu/libnss_wrapper.so",
  "/usr/lib/aarch64-linux-gnu/libnss_wrapper.so",
  "/usr/lib64/libnss_wrapper.so",
  "/usr/lib/libnss_wrapper.so",
];

/** nss_wrapper's library on this machine, or undefined (and always on Windows and macOS). */
export function nssWrapper(): string | undefined {
  if (process.platform !== "linux") return undefined;
  return NSS_WRAPPER.find((path) => existsSync(path));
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
 * inside a folder this user may write) or `<dir>/home`. Undefined without nss_wrapper.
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
  return {
    home,
    systemctlLog,
    env: {
      LD_PRELOAD: library,
      NSS_WRAPPER_PASSWD: passwd,
      NSS_WRAPPER_GROUP: groups,
      HOME: home,
      XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_STATE_HOME: join(home, ".local", "state"),
      XDG_CACHE_HOME: join(home, ".cache"),
      PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
    },
  };
}
