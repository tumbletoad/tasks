// Markdown from a task: description, notes, log entries, outcome and learnings are written by
// agents and arrive from emails, tickets and chats, so they are untrusted text. They are parsed
// here into React elements from a small subset: paragraphs with their line breaks (a paragraph
// wrapped at a fixed width flows as one), `#` lines as strong lines (no heading elements in the
// task), lists, quotes, fenced code, inline code, emphasis and links. A reference the space holds, such as M-14, links to its task, page or
// routine with its title as the tip; the service says which (ref.list), and any other stays text,
// so another system's key of the same shape never leads nowhere. Where the text names a file of
// the space (contracts' file-references.ts), a picture stands as itself and any other file as its
// chip (files/Files.tsx), by what the service says the file is; in a Preview, a picture not yet
// saved stands by its slot. Nothing is ever HTML: raw HTML in the text shows as the text it is,
// React escapes every string, and no string reaches `innerHTML`, so there is nothing to sanitise
// and Trusted Types are never asked. A link opens only through an allowed scheme (`https:`,
// `http:`, `mailto:`, `safeHref`), in a new tab with no opener and no referrer; any other link is
// its text. A link to the space on screen opens in the page instead, as the page's own links do.
import { Link, useRouter } from "@tanstack/react-router";
import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { fileReferences, replaceReferences } from "@ttasks/contracts/file-references";
import { REFS_PER_CALL } from "@ttasks/contracts/limits";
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
import { classes } from "../app/css.ts";
import { asked } from "../store/asked.ts";
import { useLive } from "../store/hooks.ts";
import { addressed, withWindow, type Addressed } from "../window/address.ts";
import { WindowLink } from "../window/WindowLink.tsx";
import css from "./Task.module.css";

const styles = classes(css, ["reference"]);

/** A source or content link opens with no opener and no referrer. */
export const LINK_REL = ["noopener", "noreferrer"].join(" ");

/** A reference such as M-14 on its own, not part of a longer word. */
const REFERENCE = /(?<![\w-])[A-Z]{1,6}-[1-9][0-9]{0,9}(?![\w-])/u;

/** Inline tokens are looked for in this order at each place; the earliest match wins. */
const INLINE = new RegExp(
  /\uE000(\d{1,3})\uE001|`([^`\n]+)`|\[([^\]\n]{1,500})\]\(([^()\s]{1,2000})\)|\*\*([^*\n]+)\*\*|(?<![\w_])__([^_\n]+)__(?![\w_])|(?<![\w*])\*([^*\n]+)\*(?!\w)|(?<![\w_])_([^_\n]+)_(?!\w)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/u
    .source + `|(${REFERENCE.source})`,
  "gu",
);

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
  tip = address,
  names,
}: {
  readonly href: string;
  /** What the text says: the shown words of a link without a label. */
  readonly address: string;
  readonly label: ReactNode;
  readonly tip?: string;
  /**
   * What it names in the space, with its title, when the text says it by reference rather than by
   * address: the title is the tip, and a screen reader says it after the reference.
   */
  readonly names?: Addressed & { readonly title: string };
}) {
  // A text drawn outside a space's session (a test's) has no space of its own.
  const space = (useContext(Session) as SessionValue | undefined)?.live.spaceId;
  const preview = useContext(InPreview);
  const own =
    space === undefined || preview
      ? undefined
      : (names ?? addressed(href, space, location.hostname));
  if (space === undefined || own === undefined) {
    return (
      <a
        href={href}
        target="_blank"
        rel={LINK_REL}
        className={names === undefined ? undefined : styles.reference}
        data-tip={tip}
        aria-description={names?.title}
      >
        {label ?? address}
      </a>
    );
  }
  return (
    <OwnLink
      space={space}
      own={own}
      address={address}
      tip={tip}
      description={names?.title}
      label={label}
    />
  );
}

/** What a reference names that the space holds, with its title. */
type Held = {
  readonly kind: "task" | "page" | "routine";
  readonly ref: string;
  readonly title: string;
};

/**
 * What the references the texts name are, as the space holds them. What one names can change (a
 * routine stops repeating, a task is renamed), so a text drawn anew asks again.
 */
const useHeld = asked<Held>(
  async (api, refs) =>
    new Map((await api.client.ref.list({ refs: [...refs] })).refs.map((held) => [held.ref, held])),
  REFS_PER_CALL,
  true,
);

const NO_CHANGES = () => () => undefined;

/**
 * The references of the space on screen that `text` names, loosely: which of them link is the
 * renderer's to decide, so code or emphasis around one costs at most a question.
 */
function useOwnRefs(text: string): string[] {
  const live = (useContext(Session) as SessionValue | undefined)?.live;
  const prefixNow = () => live?.getState().space?.ref_prefix;
  const prefix = useSyncExternalStore(live?.subscribe ?? NO_CHANGES, prefixNow, prefixNow);
  if (prefix === undefined) return [];
  return [...new Set(text.match(new RegExp(`(?<![A-Z])${prefix}-[1-9][0-9]{0,9}`, "gu")))];
}

/** A reference the space holds: a link to its task, page or routine, as its address would be. */
function RefLink({ held }: { readonly held: Held }) {
  const space = (useContext(Session) as SessionValue | undefined)?.live.spaceId ?? "";
  const href =
    held.kind === "routine"
      ? withWindow(location.href, "routine", held.ref)
      : `/s/${space}/${held.kind}/${held.ref}`;
  return (
    <TextLink href={href} address={held.ref} label={undefined} tip={held.title} names={held} />
  );
}

/**
 * A link to a thing of the space on screen, as the page's other links to it: in place, or in the
 * side panel. Its bare address shows as the thing's reference, a project's as its title.
 */
function OwnLink({
  space,
  own,
  address,
  tip,
  description,
  label,
}: {
  readonly space: string;
  readonly own: Addressed;
  readonly address: string;
  readonly tip: string;
  readonly description: string | undefined;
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
        data-tip={tip}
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
  // A link that shows its thing's reference keeps it whole.
  const whole = label === undefined && kind !== "project" ? styles.reference : undefined;
  if (kind === "task") {
    return (
      <Link
        to="/s/$space/task/$task"
        params={{ space, task: ref }}
        className={whole}
        data-tip={tip}
        aria-description={description}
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
      <PageLink
        page={{ ref, title: description ?? ref }}
        className={whole}
        tip={tip}
        description={description}
      >
        {label ?? ref}
      </PageLink>
    );
  }
  const shown = kind === "project" ? (nodes.get(ref)?.title ?? address) : ref;
  return (
    <WindowLink of={kind} value={ref} className={whole} tip={tip} description={description}>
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

/** What the text names that the space holds: its files by place, and its references. */
interface Known {
  readonly places: Files;
  /** By reference: null for one the space holds nothing by, undefined while it is asked. */
  readonly refs: ReadonlyMap<string, Held | null>;
}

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

/**
 * The inline content of one line of text. Inside a link's label (`linked`), a reference stays text:
 * a link holds no link.
 */
function inline(text: string, known: Known, key = "i", depth = 0, linked = false): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  let n = 0;
  for (const match of text.matchAll(INLINE)) {
    const start = match.index;
    if (start > at) out.push(text.slice(at, start));
    const k = `${key}.${String((n += 1))}`;
    const [whole, place, code, label, url, bold1, bold2, em1, em2, bare, ref] = match;
    const inner = (s: string, inLink = linked) =>
      depth >= MAX_DEPTH ? [s] : inline(s, known, k, depth + 1, inLink);
    const file = place === undefined ? undefined : known.places[Number(place)];
    const held = ref === undefined || linked ? undefined : known.refs.get(ref);
    if (file !== undefined) out.push(<Placed key={k} place={file} />);
    else if (code !== undefined) out.push(<code key={k}>{code}</code>);
    else if (label !== undefined && url !== undefined) out.push(link(inner(label, true), url, k));
    else if (bold1 !== undefined || bold2 !== undefined)
      out.push(<strong key={k}>{inner(bold1 ?? bold2 ?? "")}</strong>);
    else if (em1 !== undefined || em2 !== undefined)
      out.push(<em key={k}>{inner(em1 ?? em2 ?? "")}</em>);
    else if (bare !== undefined) out.push(link(undefined, bare, k));
    else if (held !== undefined && held !== null) out.push(<RefLink key={k} held={held} />);
    else out.push(whole);
    at = start + whole.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** Shorter lines are broken by their writer: an address, a list of things, a poem. */
const WRAP_WIDTH = 60;
/** A line that ends a sentence, or leads into the next line. */
const SENTENCE_END = /[.!?:]["'”’)\]*_]*$/u;
/** A break the writer asked for, as Markdown has it: two spaces or a backslash at the line's end. */
const ASKED = /(?: {2,}|\\)$/u;

/**
 * Whether a block's lines were wrapped at a fixed width, as an agent often writes, rather than
 * broken by the writer: every break not asked for follows a long line, and one falls mid-sentence.
 */
function wrapped(list: readonly string[]): boolean {
  const broken = list.slice(0, -1).filter((line) => !ASKED.test(line));
  return (
    broken.length > 0 &&
    broken.every((line) => Array.from(line.trimEnd()).length >= WRAP_WIDTH) &&
    broken.some((line) => !SENTENCE_END.test(line.trimEnd()))
  );
}

/**
 * A block's lines, each line's inline content: a wrapped block flows as one, every other keeps its
 * line breaks, and a break asked for stays in both.
 */
function lines(list: readonly string[], known: Known, key: string): ReactNode[] {
  const flows = wrapped(list);
  const out: ReactNode[] = [];
  list.forEach((line, i) => {
    const asked = i < list.length - 1 && line.endsWith("\\");
    if (i > 0) {
      const before = list[i - 1] ?? "";
      out.push(flows && !ASKED.test(before) ? " " : <br key={`${key}.br${String(i)}`} />);
    }
    out.push(...inline(asked ? line.slice(0, -1) : line, known, `${key}.${String(i)}`));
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
function markdown(text: string, headings: boolean, known: Known): ReactNode[] {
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
            <h2 key={k}>{inline(heading, known, k)}</h2>
          ) : level === 3 ? (
            <h3 key={k}>{inline(heading, known, k)}</h3>
          ) : (
            <h4 key={k}>{inline(heading, known, k)}</h4>
          )
        ) : (
          <p key={k}>
            <strong>{inline(heading, known, k)}</strong>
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
          <p>{lines(body, known, k)}</p>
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
          items[items.length - 1]?.push(current.trimStart());
        else break;
        i += 1;
      }
      const k = key();
      const children = items.map((item, j) => (
        <li key={`${k}.${String(j)}`}>{lines(item, known, `${k}.${String(j)}`)}</li>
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
    out.push(<p key={k}>{lines(body, known, k)}</p>);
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
  const other = fileReferences(text)
    .map((reference) => reference.target)
    .filter((target) => target.startsWith("at_") && !own.some((file) => file.id === target));
  const facts = useFileFacts(api, other);
  const refs = useHeld(api, useOwnRefs(text));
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
        {markdown(marked, headings, { places: placed, refs })}
      </div>
    </InPreview.Provider>
  );
}
