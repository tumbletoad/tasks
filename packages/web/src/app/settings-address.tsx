// Settings is a window over the view a person is in. Its address is the view's own with
// `?settings=<section>`, so a reload shows it again, Back closes it, Forward opens it again and a
// link to a section opens that section over the view. `?settings=` names no section: the first
// shows, and on a phone the list of sections. Choosing a section replaces the entry, so Back closes
// the window whichever sections were looked at. One window shows at a time: Settings takes the place
// of a task's window or the new task's, and Back brings that one back, its draft kept as it was.
import { useRouterState } from "@tanstack/react-router";
import { useMemo, type AnchorHTMLAttributes, type MouseEvent } from "react";
import type { MessageId } from "../i18n/intl.tsx";
import { useAddressWindow, withWindow } from "../window/address.ts";

/**
 * In the order a person looks for them: this machine's, the agents', the space's, where backups go,
 * then About.
 */
export const SECTIONS = [
  "appearance",
  "keyboard",
  "apps",
  "terminal",
  "phones",
  "levels",
  "files",
  "backups",
  "about",
] as const;

export type Section = (typeof SECTIONS)[number];

/** Each section's name, in the list and at the end of the window's path. */
export const SECTION_NAMES: Readonly<Record<Section, MessageId>> = {
  appearance: "settings.appearance",
  keyboard: "settings.keyboard",
  apps: "apps.title",
  terminal: "settings.terminal",
  phones: "phones.title",
  levels: "levels.heading",
  files: "files.heading",
  backups: "backups.title",
  about: "about.title",
};

/** What the address asks for: a section, `""` for Settings without one, or nothing. */
export function settingsOf(search: Record<string, unknown>): Section | "" | undefined {
  const value = search["settings"];
  if (value === undefined) return undefined;
  return (SECTIONS as readonly unknown[]).includes(value) ? (value as Section) : "";
}

/** `href` (a path with its search) with Settings at `section` and no other window, or without it. */
const withSettings = (href: string, section: Section | "" | undefined): string =>
  withWindow(href, "settings", section);

/**
 * Where the window's Settings… goes from `location`: Settings over the view, or nowhere when it is
 * open already, at whichever section.
 */
export function settingsFrom(location: {
  readonly href: string;
  readonly search: Record<string, unknown>;
}): string | undefined {
  return settingsOf(location.search) === undefined ? withSettings(location.href, "") : undefined;
}

export function useSettings(): {
  /** Opens Settings at `section` over the view, or goes there when Settings is open. */
  readonly open: (section?: Section | "") => void;
  readonly close: () => void;
} {
  const address = useAddressWindow("settings");
  return useMemo(
    () => ({
      open: (section: Section | "" = "") => {
        address.open(section);
      },
      close: address.close,
    }),
    [address],
  );
}

/** The setting a link led to, for Settings to bring into view once it shows. */
let asked: string | undefined;

/** The setting a link led to, once: Settings takes it when it shows a section. */
export function takeAsked(): string | undefined {
  const setting = asked;
  asked = undefined;
  return setting;
}

/** A link that opens Settings at `section` over the view on screen, with `setting` in view. */
export function SettingsLink({
  section = "",
  setting,
  onClick,
  ...props
}: { readonly section?: Section | ""; readonly setting?: string } & Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href"
>) {
  const href = useRouterState({ select: (s) => withSettings(s.location.href, section) });
  const settings = useSettings();
  return (
    <a
      {...props}
      href={href}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        asked = setting;
        settings.open(section);
      }}
    />
  );
}
