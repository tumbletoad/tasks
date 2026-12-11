// The daily macOS install's one PATH line, for zsh, macOS's shell: `~/.local/bin` is on no PATH
// there by itself. It goes into `~/.zprofile`, which a new Terminal window reads, once, and only
// when that file is absent or an ordinary file: a profile that is a link is someone's own setup,
// and another shell's profile is left alone. Then the install names the command by its full path.
// `ttasks uninstall` removes exactly this line, and the file when nothing else is in it.
import { lstatSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { PRODUCT_NAME } from "@ttasks/brand";
import { appendPrivate, atomicWrite } from "@ttasks/files";

/** The line, as it is written and as the uninstall finds it. */
export const PATH_LINE = `export PATH="$HOME/.local/bin:$PATH" # added by ${PRODUCT_NAME}`;

export const zprofilePath = (home: string): string => join(home, ".zprofile");

/** What the install did about the PATH line. */
export type PathLine =
  /** The command's folder is on the PATH already. */
  | "on_path"
  /** The line is in ~/.zprofile now: a new Terminal window finds the command. */
  | "added"
  /** It was there already. */
  | "present"
  /** No edit: the shell is not zsh, or ~/.zprofile is a link or not a file. */
  | "not_added";

/**
 * Adds the line to `~/.zprofile` when the person's shell is zsh, the command's folder `bin` is not
 * on their PATH, and the file is absent or an ordinary file.
 */
export function addPathLine(
  home: string,
  bin: string,
  env: Readonly<Record<string, string | undefined>>,
): PathLine {
  if ((env["PATH"] ?? "").split(":").includes(bin)) return "on_path";
  if (basename(env["SHELL"] ?? "") !== "zsh") return "not_added";
  const file = zprofilePath(home);
  let text = "";
  try {
    const stat = lstatSync(file);
    if (!stat.isFile()) return "not_added";
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return "not_added";
  }
  if (text.split("\n").includes(PATH_LINE)) return "present";
  try {
    // A profile made here reads like one the person made: theirs, readable by them and others.
    appendPrivate(file, `${text === "" || text.endsWith("\n") ? "" : "\n"}${PATH_LINE}\n`, 0o644);
  } catch {
    return "not_added";
  }
  return "added";
}

/** Whether an ordinary `~/.zprofile` holds the line. */
export function hasPathLine(home: string): boolean {
  const file = zprofilePath(home);
  try {
    return lstatSync(file).isFile() && readFileSync(file, "utf8").split("\n").includes(PATH_LINE);
  } catch {
    return false;
  }
}

/**
 * Removes every line with TTasks's mark from an ordinary `~/.zprofile`, its mode kept, and the file
 * when nothing else is in it; true when one was there. A file it cannot read or write throws.
 */
export function removePathLine(home: string): boolean {
  const file = zprofilePath(home);
  let stat;
  try {
    stat = lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  if (!stat.isFile()) return false;
  const lines = readFileSync(file, "utf8").split("\n");
  if (!lines.includes(PATH_LINE)) return false;
  const rest = lines.filter((line) => line !== PATH_LINE).join("\n");
  if (rest.trim() === "") rmSync(file);
  else atomicWrite(file, rest, stat.mode & 0o777);
  return true;
}
