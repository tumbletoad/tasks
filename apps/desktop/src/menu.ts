// The Mac app menu: the app's own items, with Settings… under About where a Mac app has it, and
// Command-comma to open it. The page shows Settings; the menu only asks for it.
import type { MenuItemConstructorOptions } from "electron";

export function appMenu(name: string, openSettings: () => void): MenuItemConstructorOptions {
  return {
    label: name,
    submenu: [
      { role: "about" },
      { type: "separator" },
      { label: "Settings…", accelerator: "Command+,", click: openSettings },
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  };
}
