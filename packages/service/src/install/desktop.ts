// The daily Linux install's launcher entry: `<id>.desktop` in the account's applications folder
// (`~/.local/share/applications`, beside the program's `~/.local/share/ttasks`), so TTasks is in
// the app grid and can be pinned. Its ID is DESKTOP_APP_ID, the same name the window gives Wayland
// and X11 (apps/desktop main.ts), so the dock matches the window to it. It names the stable command
// and the icon through `current`, so an update needs no new entry.
//
// Its text is a pure function of the install's paths: the uninstall removes the entry only while it
// is still exactly that text, so an entry a person edited stays.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { DESKTOP_APP_ID, PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { atomicWrite, makeDir } from "../hub/files.ts";

/** Where the entry goes for an install rooted at `<data home>/ttasks`: `<data home>/applications`. */
export function desktopEntryPath(root: string): string {
  return join(dirname(root), "applications", `${DESKTOP_APP_ID}.desktop`);
}

/** The icon the entry names: the version's own, through `current`, so it follows each update. */
export function desktopIconPath(root: string): string {
  return join(root, "current", "app", "resources", "app", "icon.svg");
}

// The two escapes of the Desktop Entry Specification, adapted from T3 Code's
// apps/desktop/src/app/DesktopLinuxUrlHandler.ts (MIT): the string escapes of every value, and
// for Exec the quoting of an argument inside them (the general unescaping runs first).
const escapeString = (value: string): string =>
  value
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");

export function escapeExecArgument(value: string): string {
  const quoted = value
    .replaceAll("\\", () => "\\\\")
    .replaceAll("`", () => "\\`")
    .replaceAll("$", () => "\\$")
    .replaceAll('"', () => '\\"')
    .replaceAll("%", () => "%%");
  return escapeString(`"${quoted}"`);
}

/** The entry's text: the stable command `command`, run as `ttasks open`. */
export function renderDesktopEntry(input: {
  readonly command: string;
  readonly icon: string;
}): string {
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${PRODUCT_NAME}`,
    "Comment=Tasks for you and your coding agents",
    `Exec=${escapeExecArgument(input.command)} open`,
    `TryExec=${escapeString(input.command)}`,
    `Icon=${escapeString(input.icon)}`,
    "Terminal=false",
    "Categories=Office;ProjectManagement;",
    `Keywords=${PRODUCT_ID};tasks;agents;`,
    `StartupWMClass=${DESKTOP_APP_ID}`,
    "StartupNotify=true",
    "",
  ].join("\n");
}

/**
 * Writes the entry (0644, by an atomic replace), making the applications folder when it is missing.
 * Returns the paths it created, for install.json: the folder, when made, and the entry, when new.
 */
export function placeDesktopEntry(root: string, command: string): string[] {
  const path = desktopEntryPath(root);
  const created: string[] = [];
  if (!existsSync(dirname(path))) {
    makeDir(dirname(path), 0o700, { recursive: false });
    created.push(dirname(path));
  }
  if (!existsSync(path)) created.push(path);
  atomicWrite(path, renderDesktopEntry({ command, icon: desktopIconPath(root) }), 0o644);
  return created;
}

/** Whether the entry at `path` is still exactly what this install wrote. */
export function isOwnDesktopEntry(root: string, command: string): boolean {
  try {
    return (
      readFileSync(desktopEntryPath(root), "utf8") ===
      renderDesktopEntry({ command, icon: desktopIconPath(root) })
    );
  } catch {
    return false;
  }
}

/** Removes the entry when it is still this install's own text; true when it went. */
export function removeDesktopEntry(root: string, command: string): boolean {
  if (!isOwnDesktopEntry(root, command)) return false;
  rmSync(desktopEntryPath(root), { force: true });
  return true;
}
