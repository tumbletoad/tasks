// Markdown from a task: description, notes, log entries, outcome and learnings are written by
// agents and arrive from emails, tickets and chats, so they are untrusted text. They are drawn here
// as React elements from the blocks blocks.ts reads: paragraphs with their line breaks (a paragraph
// wrapped at a fixed width flows as one), `#` lines as strong lines (no heading elements in the
// task), lists, quotes, fenced code, inline code, emphasis and links. A reference the space holds,
// such as M-14, links to its task, page or routine with its title as the tip; the service says
// which (ref.list), and any other stays text, so another system's key of the same shape never
// leads nowhere. Where the text names a file of the space (contracts' file-references.ts), a
// picture stands as itself and any other file as its chip (files/Files.tsx), by what the service
// says the file is; in a Preview, a picture not yet saved stands by its slot. Nothing is ever HTML:
// raw HTML in the text shows as the text it is, React escapes every string, and no string reaches
// `innerHTML`, so there is nothing to sanitise and Trusted Types are never asked. A link opens only
// through an allowed scheme (`https:`, `http:`, `mailto:`, `safeHref`), in a new tab with no opener
// and no referrer; any other link is its text. A link to the space on screen opens in the page
// instead, as the page's own links do. A version's Changes draws what one change did, in place
// (difference.ts): what came underlined, what went struck through and never a link.
import { Link, useRouter } from "@tanstack/react-router";
import {
  createContext,
  Fragment,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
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
import { useT } from "../i18n/intl.tsx";
import { PageLink } from "../library/parts.tsx";
import { linkWay, usePanel, usePanelClick } from "../panel/context.ts";
import { safeHref } from "../row/model.ts";
import { classes } from "../app/css.ts";
import { asked } from "../store/asked.ts";
import { useLive } from "../store/hooks.ts";
import { addressed, withWindow, type Addressed } from "../window/address.ts";
import { WindowLink } from "../window/WindowLink.tsx";
import { ASKED, blocks, BREAK, INLINE, wrapped, type Block, type Token } from "./blocks.ts";
import { difference, folded, type Entry, type Part, type Side } from "./difference.ts";
import css from "./Task.module.css";

const styles = classes(css, ["reference", "changes", "unchanged", "none"]);

/** A source or content link opens with no opener and no referrer. */
export const LINK_REL = ["noopener", "noreferrer"].join(" ");

/** How deep emphasis may nest inside emphasis: beyond it, the rest is text. */
const MAX_DEPTH = 4;

/** A link in the text: `label` is what it shows, else the address. */
function link(label: ReactNode, url: string, key: string, inert = false): ReactNode {
  const safe = safeHref(url);
  if (safe === undefined || inert) return label ?? url;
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
  /** Words a change replaced: no link opens, and a reference stays text. */
  readonly inert?: boolean;
  /** Labels of links whose address a change replaced: each names its address after it. */
  readonly named?: ReadonlySet<string>;
}

/**
 * The text with a mark where it names a file `find` knows, to be drawn as that file: the rule of
 * what is a reference is the one storage reads by, so code stays text. Any other stays as written.
 */
function placeFiles(
  text: string,
  find: (target: string, label: string) => Place | undefined,
): { text: string; placed: Files; ids: string[] } {
  const placed: Place[] = [];
  // What each place is, file and label, whatever its number: two versions number their own.
  const ids: string[] = [];
  const marked = replaceReferences(text, ({ target, opening }) => {
    const label = opening.replace(/^!?\[/u, "");
    const place = find(target, label);
    if (place === undefined) return undefined;
    placed.push(place);
    ids.push(`${target}\u0000${label}`);
    return `\uE000${String(placed.length - 1)}\uE001`;
  });
  return { text: marked, placed, ids };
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
    const held = ref === undefined || linked || known.inert ? undefined : known.refs.get(ref);
    if (file !== undefined) out.push(<Placed key={k} place={file} />);
    else if (code !== undefined) out.push(<code key={k}>{code}</code>);
    else if (label !== undefined && url !== undefined) {
      out.push(link(inner(label, true), url, k, known.inert));
      if (known.named?.has(label) === true) out.push(` (${url})`);
    } else if (bold1 !== undefined || bold2 !== undefined)
      out.push(<strong key={k}>{inner(bold1 ?? bold2 ?? "")}</strong>);
    else if (em1 !== undefined || em2 !== undefined)
      out.push(<em key={k}>{inner(em1 ?? em2 ?? "")}</em>);
    else if (bare !== undefined) out.push(link(undefined, bare, k, known.inert));
    else if (held !== undefined && held !== null) out.push(<RefLink key={k} held={held} />);
    else out.push(whole);
    at = start + whole.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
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

/** A block's own content: a heading's or a code block's text, or its lines. */
function content(block: Block, known: Known, key: string): ReactNode[] {
  if (block.kind === "code") return [block.text];
  if (block.kind === "heading") return inline(block.text, known, key);
  return lines(block.lines, known, key);
}

/** What a block of a comparison carries: whether it changed, and an ordered item's number. */
interface Marked {
  readonly change?: "added" | "removed" | "changed" | undefined;
  readonly value?: number | undefined;
  /**
   * The first block a fold showed, which the focus can rest on in the place of its button; `then`
   * while it takes the focus, called once it has it.
   */
  readonly focus?: { readonly then?: (() => void) | undefined } | undefined;
}

/**
 * A block's element around its content. With `headings`, a `#` line is a heading one level below
 * the screen's own (a page's title is its h1); otherwise a strong line, as in a task.
 */
function element(
  block: Block,
  headings: boolean,
  children: ReactNode,
  key: string,
  { change, value, focus }: Marked = {},
): ReactNode {
  const then = focus?.then;
  const own = {
    "data-change": change,
    tabIndex: focus === undefined ? undefined : -1,
    ref:
      then === undefined
        ? undefined
        : (at: HTMLElement | null) => {
            if (at === null) return;
            at.focus();
            then();
          },
  };
  if (block.kind === "code") {
    return (
      <pre key={key} {...own}>
        <code>{children}</code>
      </pre>
    );
  }
  if (block.kind === "heading") {
    if (!headings) {
      return (
        <p key={key} {...own}>
          <strong>{children}</strong>
        </p>
      );
    }
    const level = Math.min(block.level + 1, 4);
    return level === 2 ? (
      <h2 key={key} {...own}>
        {children}
      </h2>
    ) : level === 3 ? (
      <h3 key={key} {...own}>
        {children}
      </h3>
    ) : (
      <h4 key={key} {...own}>
        {children}
      </h4>
    );
  }
  if (block.kind === "quote") {
    return (
      <blockquote key={key} {...own}>
        <p>{children}</p>
      </blockquote>
    );
  }
  if (block.kind === "item") {
    return (
      <li key={key} {...own} value={value}>
        {children}
      </li>
    );
  }
  return (
    <p key={key} {...own}>
      {children}
    </p>
  );
}

/** A drawn block; a list item names its list, and the number a numbered list starts at. */
interface Drawn {
  readonly node: ReactNode;
  readonly list?: { readonly key: string; readonly start: number | undefined } | undefined;
}

/** Drawn blocks with each run of items of one list in its list. */
function inLists(drawn: readonly Drawn[]): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < drawn.length) {
    const list = drawn[i]?.list;
    if (list === undefined) {
      out.push(drawn[i]?.node);
      i += 1;
      continue;
    }
    const items: ReactNode[] = [];
    while (i < drawn.length && drawn[i]?.list?.key === list.key) {
      items.push(drawn[i]?.node);
      i += 1;
    }
    const key = `l${String(i)}`;
    out.push(
      list.start === undefined ? (
        <ul key={key}>{items}</ul>
      ) : (
        <ol key={key} start={list.start === 1 ? undefined : list.start}>
          {items}
        </ol>
      ),
    );
  }
  return out;
}

/** The blocks of a Markdown text, as React elements. */
function markdown(text: string, headings: boolean, known: Known): ReactNode[] {
  return inLists(
    blocks(text).map((block, i) => {
      const key = `b${String(i)}`;
      return {
        node: element(block, headings, content(block, known, key), key),
        list: block.kind === "item" ? { key: String(block.list), start: block.number } : undefined,
      };
    }),
  );
}

/** Tokens drawn as their source reads, a break as a break, in code as written. */
function drawTokens(list: readonly Token[], known: Known, code: boolean, key: string): ReactNode[] {
  if (code) return [list.map((t) => t.text).join("")];
  const out: ReactNode[] = [];
  let source = "";
  const flush = () => {
    if (source !== "") out.push(...inline(source, known, `${key}.${String(out.length)}`));
    source = "";
  };
  list.forEach((token, i) => {
    const gap = i > 0 && token.gap ? " " : "";
    if (token === BREAK || token.key === BREAK.key) {
      flush();
      out.push(<br key={`${key}.br${String(i)}`} />);
      return;
    }
    source += gap + token.text;
  });
  flush();
  return out;
}

/** Words that came, with what a screen reader says before them. */
function Came({ children }: { readonly children: ReactNode }) {
  const t = useT();
  return (
    <ins>
      <span className="visually-hidden">{t("versions.added")} </span>
      {children}
    </ins>
  );
}

/** Words that went. */
function Went({ children }: { readonly children: ReactNode }) {
  const t = useT();
  return (
    <del>
      <span className="visually-hidden">{t("versions.removed")} </span>
      {children}
    </del>
  );
}

/** The labels of the links in a text, also inside emphasis, as `inline` finds them. */
function labels(text: string, depth = 0): string[] {
  return [...text.matchAll(INLINE)].flatMap((match) => {
    const [, , , label, url, bold1, bold2, em1, em2] = match;
    if (label !== undefined && url !== undefined) return [label];
    const inner = bold1 ?? bold2 ?? em1 ?? em2;
    return inner === undefined || depth >= MAX_DEPTH ? [] : labels(inner, depth + 1);
  });
}

/** The labels of the links among `list`. */
const linksOf = (list: readonly Token[]): string[] => list.flatMap((t) => labels(t.text));

/** The labels of links whose address a change replaced: a link went and one came with its label. */
function renamed(entries: readonly Entry[]): Set<string> {
  const went = new Set<string>();
  const came = new Set<string>();
  for (const entry of entries) {
    if (entry.mark === "removed") linksOf(entry.tokens).forEach((l) => went.add(l));
    else if (entry.mark === "added") linksOf(entry.tokens).forEach((l) => came.add(l));
    else if (entry.mark === "changed") {
      for (const part of entry.parts) {
        if (part.mark === "kept") continue;
        linksOf([part.token]).forEach((l) => (part.mark === "removed" ? went : came).add(l));
      }
    }
  }
  return new Set([...went].filter((label) => came.has(label)));
}

/** What the words before and after a change name: `went` and `came` draw what it replaced. */
interface Sides {
  readonly went: Known;
  readonly kept: Known;
  readonly came: Known;
}

/** A changed block's parts, each run of words that went or came marked as such. */
function drawParts(parts: readonly Part[], known: Sides, code: boolean, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < parts.length) {
    const mark = parts[i]?.mark;
    const run: Token[] = [];
    while (i < parts.length && parts[i]?.mark === mark) {
      run.push((parts[i] as Part).token);
      i += 1;
    }
    const k = `${key}.${String(i)}`;
    if (out.length > 0 && run[0]?.gap === true && !code) out.push(" ");
    const side = mark === "removed" ? known.went : mark === "added" ? known.came : known.kept;
    const drawn = drawTokens(run, side, code, k);
    out.push(
      mark === "kept" ? (
        <Fragment key={k}>{drawn}</Fragment>
      ) : mark === "added" ? (
        <Came key={k}>{drawn}</Came>
      ) : (
        <Went key={k}>{drawn}</Went>
      ),
    );
  }
  return out;
}

/**
 * What one change did to a text, in place: what came underlined, what went struck through, a bar in
 * the margin beside each block it touched, and long runs of unchanged blocks folded.
 */
function Difference({
  before,
  after,
  headings,
  known,
}: {
  readonly before: Side;
  readonly after: Side;
  readonly headings: boolean;
  readonly known: { readonly was: Known; readonly now: Known };
}) {
  const t = useT();
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [shown, setShown] = useState<number>();
  const entries = useMemo(() => difference(before, after), [before, after]);
  if (entries.every((entry) => entry.mark === "kept")) {
    return (
      <p className={styles.none} data-part="changes-none">
        {t(before.text === after.text ? "versions.same" : "versions.spacing")}
      </p>
    );
  }
  const named = renamed(entries);
  const sides: Sides = {
    went: { ...known.was, inert: true, named },
    kept: known.now,
    came: { ...known.now, named },
  };
  const drawn: Drawn[] = [];
  const draw = (entry: Entry, key: string, focus?: Marked["focus"]) => {
    const { block } = entry;
    const code = block.kind === "code";
    // Items of one kind side by side are one list: the words before and after number them apart.
    const list =
      block.kind === "item"
        ? { key: block.number === undefined ? "ul" : "ol", start: block.number }
        : undefined;
    // An ordered list keeps the numbers of the words after the change, past an item that went.
    const value = block.kind === "item" ? block.number : undefined;
    const node =
      entry.mark === "kept"
        ? element(block, headings, content(block, known.now, key), key, { value, focus })
        : entry.mark === "added"
          ? element(
              block,
              headings,
              <Came>{drawTokens(entry.tokens, sides.came, code, key)}</Came>,
              key,
              { change: "added", value },
            )
          : entry.mark === "removed"
            ? element(
                block,
                headings,
                <Went>{drawTokens(entry.tokens, sides.went, code, key)}</Went>,
                key,
                { change: "removed" },
              )
            : element(block, headings, drawParts(entry.parts, sides, code, key), key, {
                change: "changed",
                value,
              });
    drawn.push({ node, list });
  };
  folded(entries).forEach((entry, i) => {
    const key = `d${String(i)}`;
    if (entry.mark !== "folded") {
      draw(entry, key);
      return;
    }
    if (open.has(i)) {
      entry.entries.forEach((one, j) => {
        const then =
          shown === i
            ? () => {
                setShown(undefined);
              }
            : undefined;
        draw(one, `${key}.${String(j)}`, j === 0 ? { then } : undefined);
      });
      return;
    }
    drawn.push({
      node: (
        <button
          key={key}
          type="button"
          className={styles.unchanged}
          data-part="changes-unchanged"
          onClick={() => {
            setOpen(new Set([...open, i]));
            setShown(i);
          }}
        >
          {t("versions.unchanged")}
        </button>
      ),
    });
  });
  return <>{inLists(drawn)}</>;
}

/**
 * A Markdown text in a container of its own: `dir="auto"`, so each text keeps its direction. With
 * `before`, what the change from those words to `text` did.
 */
export function Markdown({
  text,
  before,
  className,
  headings = false,
  files,
  preview = false,
}: {
  readonly text: string;
  /** The words a change replaced with `text`: the text is drawn as that change. */
  readonly before?: string | undefined;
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
  // A picture the change removed is drawn too: both versions' files and references are asked.
  const both = before === undefined ? text : `${before}\n${text}`;
  const other = fileReferences(both)
    .map((reference) => reference.target)
    .filter((target) => target.startsWith("at_") && !own.some((file) => file.id === target));
  const facts = useFileFacts(api, other);
  const refs = useHeld(api, useOwnRefs(both));
  const find = (target: string, label: string): Place | undefined => {
    if (!target.startsWith("at_")) {
      const picture = drafts.get(Number(target));
      return picture === undefined ? undefined : { kind: "draft", picture };
    }
    const file = own.find((one) => one.id === target) ?? facts.get(target);
    if (file === null || (file === undefined && api === undefined)) return undefined;
    return file === undefined ? { kind: "asked" } : { kind: "file", file, label };
  };
  const now = placeFiles(text, find);
  const was = before === undefined ? undefined : placeFiles(before, find);
  return (
    <InPreview.Provider value={preview}>
      <div
        className={was === undefined ? className : `${className ?? ""} ${styles.changes}`.trim()}
        dir="auto"
        data-md=""
      >
        {was === undefined ? (
          markdown(now.text, headings, { places: now.placed, refs })
        ) : (
          <Difference
            before={{ text: was.text, places: was.ids }}
            after={{ text: now.text, places: now.ids }}
            headings={headings}
            known={{ was: { places: was.placed, refs }, now: { places: now.placed, refs } }}
          />
        )}
      </div>
    </InPreview.Provider>
  );
}
