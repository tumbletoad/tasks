// The system's menu on a right click where the page opens no menu of its own (a row and a fact's
// pill have the page's, which cancels the click, so this one never opens with it): spelling
// suggestions and Cut, Copy, Paste and Select All in a field, Copy on selected words, Copy link on a
// link the window would open outside, Copy image on a picture. Where none applies, as on words with
// nothing selected, no menu opens: a menu of greyed lines offers nothing, and Select All would take
// the whole page with its side menu.
import {
  clipboard,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";
import { onOrigin, opensOutside } from "./rules.ts";
import { say } from "./words.ts";

/** At most this many spelling suggestions, as a browser offers them. */
const SUGGESTIONS = 5;

/** A line that runs `run`, with the system's key for it when it has one (Ctrl, or Cmd on a Mac). */
function line(
  label: string,
  run: () => void,
  enabled = true,
  key?: string,
): MenuItemConstructorOptions {
  return {
    label,
    enabled,
    ...(key === undefined ? {} : { accelerator: `CommandOrControl+${key}` }),
    click: run,
  };
}

/** The address a mail link writes to, or undefined for any other link. */
function mailAddressOf(link: string): string | undefined {
  const url = new URL(link);
  if (url.protocol !== "mailto:" || url.pathname === "") return undefined;
  try {
    return decodeURIComponent(url.pathname);
  } catch {
    return undefined;
  }
}

/** The menu for a right click in `contents`, which shows the service at `origin`; empty for none. */
export function textMenu(
  contents: WebContents,
  params: ContextMenuParams,
  origin: string | undefined,
): MenuItemConstructorOptions[] {
  const groups: MenuItemConstructorOptions[][] = [];
  const edit = params.editFlags;

  if (params.isEditable && params.misspelledWord !== "") {
    groups.push(
      params.dictionarySuggestions.slice(0, SUGGESTIONS).map((word) =>
        line(word, () => {
          contents.replaceMisspelling(word);
        }),
      ),
    );
  }

  const link = params.linkURL;
  if (link !== "" && opensOutside(link) && !onOrigin(link, origin)) {
    const address = mailAddressOf(link);
    groups.push([
      address === undefined
        ? line(say("window.copyLink"), () => {
            clipboard.writeText(link).catch(() => undefined);
          })
        : line("Copy email address", () => {
            clipboard.writeText(address).catch(() => undefined);
          }),
    ]);
  }

  if (params.mediaType === "image" && params.hasImageContents) {
    groups.push([
      line("Copy image", () => {
        contents.copyImageAt(params.x, params.y);
      }),
    ]);
  }

  const copy = line(
    "Copy",
    () => {
      contents.copy();
    },
    edit.canCopy,
    "C",
  );
  if (params.isEditable) {
    groups.push([
      line(
        "Cut",
        () => {
          contents.cut();
        },
        edit.canCut,
        "X",
      ),
      copy,
      line(
        "Paste",
        () => {
          contents.paste();
        },
        edit.canPaste,
        "V",
      ),
      line(
        "Select All",
        () => {
          contents.selectAll();
        },
        edit.canSelectAll,
        "A",
      ),
    ]);
  } else if (edit.canCopy) {
    groups.push([copy]);
  }

  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, i) => (i === 0 ? group : [{ type: "separator" as const }, ...group]));
}
