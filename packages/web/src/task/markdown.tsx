// Markdown from a task: description, notes, log entries, outcome and learnings are written by
// agents and arrive from emails, tickets and chats, so they are untrusted text. They are parsed
// here into React elements from a small subset: paragraphs with their line breaks, `#` lines as
// strong lines (no heading elements in the task), lists, quotes, fenced code, inline code,
// emphasis and links. Where the text names a file of the space (contracts' file-references.ts), a
// picture stands as itself and any other file as its chip (files/Files.tsx), by what the service
// says the file is; in a Preview, a picture not yet saved stands by its slot. Nothing is ever HTML: raw HTML in the text shows as the
// text it is, React escapes every string, and no string reaches `innerHTML`, so there is nothing to sanitise and
// Trusted Types are never asked. A link opens only through an allowed scheme (`https:`, `http:`,
// `mailto:`, `safeHref`), in a new tab with no opener and no referrer; any other link is its text.
// A link to the space on screen opens in the page instead, as the page's own links do.
import { Link, useRouter } from "@tanstack/react-router";
import { createContext, useContext, type ReactNode } from "react";
import { fileReferences, replaceReferences } from "@ttasks/contracts/file-references";
import { Session, type SessionValue } from "../context.ts";
import {
  DraftPictures,
  DraftPlaced,
  FileChip,
  PlacedPicture,
  type DraftPicture,
} from "../files/Files.tsx";
import { isPicture, useFileFacts, type EntryFile } from "../files/files.ts";
import { PageLink } from "../library/parts.tsx";
import { linkWay, usePanel, usePanelClick } from "../panel/context.ts";
import { safeHref } from "../row/model.ts";
import { useLive } from "../store/hooks.ts";
import { addressed, type Addressed } from "../window/address.ts";
import { WindowLink } from "../window/WindowLink.tsx";

/** A source or content link opens with no opener and no referrer. */
export const LINK_REL = ["noopener", "noreferrer"].join(" ");

/** Inline tokens are looked for in this order at each place; the earliest match wins. */
const INLINE =
  /\uE000(\d{1,3})\uE001|`([^`\n]+)`|\[([^\]\n]{1,500})\]\(([^()\s]{1,2000})\)|\*\*([^*\n]+)\*\*|(?<![\w_])__([^_\n]+)__(?![\w_])|(?<![\w*])\*([^*\n]+)\*(?!\w)|(?<![\w_])_([^_\n]+)_(?!\w)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/gu;

/** How deep emphasis may nest inside emphasis: beyond it, the rest is text. */
const MAX_DEPTH = 4;

/** A link in the text: `label` is what it shows, else the address. */
function link(label: ReactNode, url: string, key: string): ReactNode {
  const safe = safeHref(url);
  if (safe === undefined) return label ?? url;
  return <TextLink key={key} href={safe.href} address={url} label={label} />;
}

/**
 * A Preview of a text being edited: its links open outside, as any address does, so following one
 * leaves the editor open with what was typed.
 */
const InPreview = createContext(false);

function TextLink({
  href,
  address,
  label,
}: {
  readonly href: string;
  readonly address: string;
  readonly label: ReactNode;
}) {
  // A text drawn outside a space's session (a test's) has no space of its own.
  const space = (useContext(Session) as SessionValue | undefined)?.live.spaceId;
  const preview = useContext(InPreview);
  const own =
    space === undefined || preview ? undefined : addressed(href, space, location.hostname);
  if (space === undefined || own === undefined) {
    return (
      <a href={href} target="_blank" rel={LINK_REL} data-tip={address}>
        {label ?? address}
      </a>
    );
  }
  return <OwnLink space={space} own={own} address={address} label={label} />;
}

/**
 * A link to a thing of the space on screen, as the page's other links to it: in place, or in the
 * side panel. Its bare address shows as the thing's reference, a project's as its title.
 */
function OwnLink({
  space,
  own,
  address,
  label,
}: {
  readonly space: string;
  readonly own: Addressed;
  readonly address: string;
  readonly label: ReactNode;
}) {
  const click = usePanelClick();
  const panel = usePanel();
  const router = useRouter();
  const { nodes } = useLive();
  if (own.kind === "place") {
    return (
      <a
        href={own.href}
        data-tip={address}
        onClick={(event) => {
          if (linkWay(event, panel !== undefined) === "browser") return;
          event.preventDefault();
          void router.navigate({ href: own.href });
        }}
      >
        {label ?? address}
      </a>
    );
  }
  const { kind, ref } = own;
  if (kind === "task") {
    return (
      <Link
        to="/s/$space/task/$task"
        params={{ space, task: ref }}
        data-tip={address}
        onClick={(event) => {
          click(event, { kind, ref });
        }}
      >
        {label ?? ref}
      </Link>
    );
  }
  if (kind === "page") {
    return (
      <PageLink page={{ ref, title: ref }} tip={address}>
        {label ?? ref}
      </PageLink>
    );
  }
  const shown = kind === "project" ? (nodes.get(ref)?.title ?? address) : ref;
  return (
    <WindowLink of={kind} value={ref} tip={address}>
      {label ?? shown}
    </WindowLink>
  );
}

/** What stands where the text names a file. */
type Place =
  | { readonly kind: "file"; readonly file: EntryFile; readonly label: string }
  | { readonly kind: "draft"; readonly picture: DraftPicture }
  /** The service is asked what the file is. */
  | { readonly kind: "asked" };

/** The places, in the order of the marks that stand in them. */
type Files = readonly Place[];

/**
 * The text with a mark where it names a file `find` knows, to be drawn as that file: the rule of
 * what is a reference is the one storage reads by, so code stays text. Any other stays as written.
 */
function placeFiles(
  text: string,
  find: (target: string, label: string) => Place | undefined,
): { text: string; placed: Files } {
  const placed: Place[] = [];
  const marked = replaceReferences(text, ({ target, opening }) => {
    const place = find(target, opening.replace(/^!?\[/u, ""));
    if (place === undefined) return undefined;
    placed.push(place);
    return `\uE000${String(placed.length - 1)}\uE001`;
  });
  return { text: marked, placed };
}

/** A place in the text: a picture as itself, any other file as its chip. */
function Placed({ place }: { readonly place: Place }) {
  if (place.kind === "asked") return null;
  if (place.kind === "draft") return <DraftPlaced picture={place.picture} />;
  return isPicture(place.file) ? (
    <PlacedPicture file={place.file} label={place.label} />
  ) : (
    <FileChip file={place.file} />
  );
}

/** The inline content of one line of text. */
function inline(text: string, files: Files, key = "i", depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  let n = 0;
  for (const match of text.matchAll(INLINE)) {
    const start = match.index;
    if (start > at) out.push(text.slice(at, start));
    const k = `${key}.${String((n += 1))}`;
    const [whole, place, code, label, url, bold1, bold2, em1, em2, bare] = match;
    const inner = (s: string) => (depth >= MAX_DEPTH ? [s] : inline(s, files, k, depth + 1));
    const file = place === undefined ? undefined : files[Number(place)];
    if (file !== undefined) out.push(<Placed key={k} place={file} />);
    else if (code !== undefined) out.push(<code key={k}>{code}</code>);
    else if (label !== undefined && url !== undefined) out.push(link(inner(label), url, k));
    else if (bold1 !== undefined || bold2 !== undefined)
      out.push(<strong key={k}>{inner(bold1 ?? bold2 ?? "")}</strong>);
    else if (em1 !== undefined || em2 !== undefined)
      out.push(<em key={k}>{inner(em1 ?? em2 ?? "")}</em>);
    else if (bare !== undefined) out.push(link(undefined, bare, k));
    else out.push(whole);
    at = start + whole.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** Lines joined with line breaks, each line's inline content. */
function lines(list: readonly string[], files: Files, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  list.forEach((line, i) => {
    if (i > 0) out.push(<br key={`${key}.br${String(i)}`} />);
    out.push(...inline(line, files, `${key}.${String(i)}`));
  });
  return out;
}

// Every block pattern has at most one unbounded quantifier that can meet another over the same
// characters, so a long run of spaces or marks parses in linear time: the text is untrusted.
const FENCE = /^\s{0,3}(```|~~~)/u;
const HEADING_START = /^\s{0,3}#{1,6}(?:\s|$)/u;
const QUOTE = /^\s{0,3}>\s?(.*)$/u;
const BULLET = /^\s{0,3}[-*+]\s+(.*)$/u;
const NUMBERED = /^\s{0,3}\d{1,9}[.)]\s+(.*)$/u;
const BLANK = /^\s*$/u;

/**
 * A `#` line's text, without its marks and an optional closing run of `#` (CommonMark: the closing
 * run follows a space, so "C#" keeps its mark), or undefined when the line is no heading. Plain
 * scans, not one pattern: a lazy body between two runs of spaces backtracks without bound.
 */
/** A `#` line's level, 1 to 6. */
const levelOf = (line: string): number => /#+/u.exec(line)?.[0].length ?? 1;

function headingOf(line: string): string | undefined {
  const start = HEADING_START.exec(line);
  if (start === null) return undefined;
  const body = line.slice(start[0].length).trim();
  let end = body.length;
  while (end > 0 && body[end - 1] === "#") end -= 1;
  if (end === 0) return "";
  return end < body.length && /\s/u.test(body[end - 1] ?? "") ? body.slice(0, end).trimEnd() : body;
}

/**
 * The blocks of a Markdown text, as React elements. With `headings`, a `#` line is a heading one
 * level below the screen's own (a page's title is its h1); otherwise a strong line, as in a task.
 */
function markdown(text: string, headings: boolean, files: Files): ReactNode[] {
  const all = text.replace(/\r\n?/gu, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  const key = () => `b${String(out.length)}`;
  while (i < all.length) {
    const line = all[i] ?? "";
    if (BLANK.test(line)) {
      i += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence !== null) {
      const body: string[] = [];
      i += 1;
      while (i < all.length && !(all[i] ?? "").trimStart().startsWith(fence[1] ?? "```")) {
        body.push(all[i] ?? "");
        i += 1;
      }
      i += 1;
      out.push(
        <pre key={key()}>
          <code>{body.join("\n")}</code>
        </pre>,
      );
      continue;
    }
    const heading = headingOf(line);
    if (heading !== undefined) {
      const k = key();
      const level = Math.min(levelOf(line) + 1, 4);
      out.push(
        headings ? (
          level === 2 ? (
            <h2 key={k}>{inline(heading, files, k)}</h2>
          ) : level === 3 ? (
            <h3 key={k}>{inline(heading, files, k)}</h3>
          ) : (
            <h4 key={k}>{inline(heading, files, k)}</h4>
          )
        ) : (
          <p key={k}>
            <strong>{inline(heading, files, k)}</strong>
          </p>
        ),
      );
      i += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < all.length && QUOTE.test(all[i] ?? "")) {
        body.push(QUOTE.exec(all[i] ?? "")?.[1] ?? "");
        i += 1;
      }
      const k = key();
      out.push(
        <blockquote key={k}>
          <p>{lines(body, files, k)}</p>
        </blockquote>,
      );
      continue;
    }
    const ordered = NUMBERED.test(line);
    if (ordered || BULLET.test(line)) {
      const marker = ordered ? NUMBERED : BULLET;
      const items: string[][] = [];
      while (i < all.length) {
        const current = all[i] ?? "";
        const item = marker.exec(current);
        if (item !== null) items.push([item[1] ?? ""]);
        else if (!BLANK.test(current) && /^\s+\S/u.test(current) && items.length > 0)
          items[items.length - 1]?.push(current.trim());
        else break;
        i += 1;
      }
      const k = key();
      const children = items.map((item, j) => (
        <li key={`${k}.${String(j)}`}>{lines(item, files, `${k}.${String(j)}`)}</li>
      ));
      out.push(ordered ? <ol key={k}>{children}</ol> : <ul key={k}>{children}</ul>);
      continue;
    }
    const body: string[] = [];
    while (i < all.length) {
      const current = all[i] ?? "";
      if (
        BLANK.test(current) ||
        FENCE.test(current) ||
        headingOf(current) !== undefined ||
        QUOTE.test(current) ||
        BULLET.test(current) ||
        NUMBERED.test(current)
      ) {
        break;
      }
      body.push(current);
      i += 1;
    }
    const k = key();
    out.push(<p key={k}>{lines(body, files, k)}</p>);
  }
  return out;
}

/** A Markdown text in a container of its own: `dir="auto"`, so each text keeps its direction. */
export function Markdown({
  text,
  className,
  headings = false,
  files,
  preview = false,
}: {
  readonly text: string;
  readonly className?: string | undefined;
  /** A page's body: its `#` lines are headings. */
  readonly headings?: boolean;
  /** The entry's files, which its text may name at a place; the service is asked of any other. */
  readonly files?: readonly EntryFile[] | undefined;
  /** The Preview of a text being edited. */
  readonly preview?: boolean;
}) {
  const api = (useContext(Session) as SessionValue | undefined)?.api;
  const drafts = useContext(DraftPictures);
  const own = files ?? [];
  const asked = fileReferences(text)
    .map((reference) => reference.target)
    .filter((target) => target.startsWith("at_") && !own.some((file) => file.id === target));
  const facts = useFileFacts(api, asked);
  const { text: marked, placed } = placeFiles(text, (target, label): Place | undefined => {
    if (!target.startsWith("at_")) {
      const picture = drafts.get(Number(target));
      return picture === undefined ? undefined : { kind: "draft", picture };
    }
    const file = own.find((one) => one.id === target) ?? facts.get(target);
    if (file === null || (file === undefined && api === undefined)) return undefined;
    return file === undefined ? { kind: "asked" } : { kind: "file", file, label };
  });
  return (
    <InPreview.Provider value={preview}>
      <div className={className} dir="auto" data-md="">
        {markdown(marked, headings, placed)}
      </div>
    </InPreview.Provider>
  );
}
