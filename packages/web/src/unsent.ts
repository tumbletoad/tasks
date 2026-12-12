// What a person typed for a task and has not sent: a composer's draft and the run chosen beside it,
// a note on its way, a title or a text being typed (each tab its own) and a field edit the service
// did not take. Each is kept in the browser (kept.ts), so a reload or a crash of the tab brings it
// back, and this module is the only way to them: it lists every kept value of a space, lets go of
// exactly the value a caller holds, and tells of every change, made in this tab or in another.
//
// A value is let go when the service has answered that it holds the words, or when the person lets
// them go, and only while it is still the value the caller holds: a newer one typed meanwhile, here
// or in another tab, stays. A task that is finished, in the Trash or not found keeps its words: the
// foot of the Trash lists them (views/Trash.tsx). What is read back is untrusted (another page served
// at this origin could have written it), so each kind is read by its shape and shown only as text.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { changeOf, type Field, type Words } from "./edit/change.ts";
import { USER_LIMITS } from "@ttasks/contracts/limits";
import { lastUsed, type LastUsed } from "@ttasks/contracts/runs";
import type { ActionKeeper, KeptAction, Unsaved, UnsavedKeeper } from "./edit/edits.ts";
import { browserKept, onKept, onKeptUnder, tabKept, type Kept } from "./kept.ts";
import type { UploadedFile } from "./api.ts";
import { draftFilesOf, shownFiles, type DraftFile } from "./files/attach.ts";

/** The composer's own limit: a longer draft is not kept. */
export const DRAFT_MAX = 20_000;
/** A note on its way holds what the service takes: a full draft with its files' names in it. */
const NOTE_MAX = USER_LIMITS.note;
// A task's fields take what the service takes: a longer text would only be refused.
export const TITLE_MAX = USER_LIMITS.title;
/** A title as typed: more than any title, so its shortcuts have room. */
export const TYPED_MAX = 500;
export const BRIEF_MAX = USER_LIMITS.brief;
/** A note's or a description's, the longest text a person corrects. */
export const TEXT_MAX = Math.min(USER_LIMITS.description, USER_LIMITS.note);

const draftName = (space: string, task: string) => `draft.${space}.${task}`;
/** The files beside the draft, which its text names by their slots. */
const filesName = (space: string, task: string) => `files.${space}.${task}`;
/** Each note on its way is kept under its own request ID. */
const notePrefix = (space: string, task: string) => `note.${space}.${task}`;
const titlePrefix = (space: string, task: string) => `title.${space}.${task}.`;
const textPrefix = (space: string, task: string) => `text.${space}.${task}.`;
/** Each refused edit under its own ID. */
const editPrefix = (space: string) => `edit.${space}.`;
const editName = (space: string, task: string, field: string, id: string) =>
  `${editPrefix(space)}${task}.${field}.${id}`;
const editNames = (space: string): string[] => browserKept.names(editPrefix(space));
const choiceName = (space: string, task: string) => `choice.${space}.${task}`;
const KINDS = [
  "draft.",
  "files.",
  "note.",
  "title.",
  "text.",
  "edit.",
  "action.",
  "choice.",
] as const;

const listeners = new Set<() => void>();
let hearing: (() => void) | undefined;

function tell(): void {
  for (const listener of [...listeners]) listener();
}

function keep(name: string, value: string | undefined, kept: Kept = browserKept): void {
  kept.keep(name, value);
  tell();
}

/**
 * Something kept changed, in this tab or another: a draft, a note, a title, a field edit or a
 * run's choice.
 */
export function onUnsent(listener: () => void): () => void {
  listeners.add(listener);
  if (hearing === undefined) {
    const stops = KINDS.map((prefix) => onKeptUnder(prefix, tell));
    hearing = () => {
      for (const stop of stops) stop();
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      hearing?.();
      hearing = undefined;
    }
  };
}

/**
 * What a draft sends: as typed, without the blank lines around it. The first line keeps its
 * indent, so pasted code arrives as it was. Empty when nothing was typed.
 */
export const wordsOf = (text: string): string =>
  text.trim() === "" ? "" : text.replace(/^(?:[ \t]*\r?\n)+/u, "").trimEnd();

// The composer's draft, one per task for the browser.

const draftOf = (value: string | undefined): string =>
  value !== undefined && value.length <= DRAFT_MAX ? value : "";

export function readDraft(space: string, task: string): string {
  return draftOf(browserKept.read(draftName(space, task)));
}

/** Keeps what the task's composer holds; "" lets it go. A note on its way stays. */
export function keepDraft(space: string, task: string, text: string): void {
  keep(draftName(space, task), text === "" || text.length > DRAFT_MAX ? undefined : text);
}

/** Whether the task's composer holds words or files the person has not sent, or a note waits. */
function hasDraft(space: string, task: string): boolean {
  const draft = readDraft(space, task);
  return (
    wordsOf(draft) !== "" ||
    shownFiles(draft, readDraftFiles(space, task)).length > 0 ||
    notesAt(space, task).length > 0
  );
}

/** Whether the task holds a draft or a waiting note, kept current as one comes or goes. */
export function useHasDraft(space: string, task: string): boolean {
  return useSyncExternalStore(onUnsent, () => hasDraft(space, task));
}

/** Another tab changed this task's draft. */
export function onDraft(space: string, task: string, listener: (text: string) => void): () => void {
  return onKept(draftName(space, task), (value) => {
    listener(draftOf(value));
  });
}

/** What a new window's draft keeps its files under: its kind's own name, never a task's ID. */
export const newHolder = (kind: "task" | "routine"): string => `new.${kind}`;

/**
 * Where a draft's files are kept: where its words are. A task's draft belongs to the browser; a
 * new window's to its tab (window/draft.ts), so another tab's window never takes its pictures.
 */
const filesKept = (task: string): Kept => (task.startsWith("new.") ? tabKept : browserKept);

/** The files beside the task's draft (files/attach.ts). */
export function readDraftFiles(space: string, task: string): DraftFile[] {
  return draftFilesOf(filesKept(task).json(filesName(space, task)));
}

/** Keeps the files beside the task's draft; none lets them go. */
export function keepDraftFiles(space: string, task: string, files: readonly DraftFile[]): void {
  keep(
    filesName(space, task),
    files.length === 0 ? undefined : JSON.stringify(files),
    filesKept(task),
  );
}

/** The files beside the task's draft, as this tab and, for a task's, the others change them. */
export function useDraftFiles(space: string, task: string): DraftFile[] {
  const kept = useSyncExternalStore(onUnsent, () => filesKept(task).read(filesName(space, task)));
  return useMemo(() => readDraftFiles(space, task), [kept, space, task]);
}

// The run a person chose on a task's chip, one per task for the browser, beside its draft: it
// survives what the draft survives until a run takes it.

/** The run chosen on the task's chip that no run took yet, as a last run is kept. */
export interface KeptChoice {
  readonly choice: LastUsed | undefined;
  /** As it is kept: what a run that takes it lets go (`letGoChoice`). */
  readonly kept: string | undefined;
}

export function useChoice(space: string, task: string): KeptChoice {
  const kept = useSyncExternalStore(onUnsent, () => browserKept.read(choiceName(space, task)));
  return useMemo(() => {
    const value = kept === undefined ? undefined : browserKept.json(choiceName(space, task));
    const choice =
      typeof value === "object" && value !== null
        ? lastUsed(value as Record<string, unknown>)
        : undefined;
    return { choice: choice?.run === undefined ? undefined : choice, kept };
  }, [kept, space, task]);
}

export function keepChoice(space: string, task: string, choice: LastUsed): void {
  keep(choiceName(space, task), JSON.stringify(choice));
}

/** A run took the choice `kept`: it goes, unless the person chose again meanwhile. */
export function letGoChoice(space: string, task: string, kept: string): void {
  if (browserKept.read(choiceName(space, task)) === kept) keep(choiceName(space, task), undefined);
}

// A note on its way: kept from the moment it is sent until the service answered that it holds it,
// each under its own request ID, so a second note sent before the first one's answer takes nothing
// of it.

/**
 * A note on its way: its words as sent, the files it attaches in their order (each chip names its
 * file's place among them), and the request ID that saves it once, also after a reload. It waits
 * here for its files' uploads too.
 */
export interface NoteRequest {
  readonly words: string;
  readonly id: string;
  readonly files?: readonly DraftFile[];
  /** It went to the service once: the service may hold it under its ID. */
  readonly went?: true;
}

const NOTE_ID = /^[0-9a-f-]{36}$/u;

/** What a note attaches, once every one of its files is uploaded. */
export function noteUploads(note: NoteRequest): UploadedFile[] | undefined {
  const uploads: UploadedFile[] = [];
  for (const { upload, name } of note.files ?? []) {
    if (upload === undefined) return undefined;
    uploads.push({ ...upload, name });
  }
  return uploads;
}

/** Whether two notes are the same request: the same words with the same uploads, in their order. */
export function sameNote(a: NoteRequest, b: NoteRequest): boolean {
  const kept = (note: NoteRequest) =>
    JSON.stringify(noteUploads(note)?.map(({ sha256, name }) => [sha256, name]));
  return a.words === b.words && noteUploads(a) !== undefined && kept(a) === kept(b);
}

function noteOf(value: unknown): NoteRequest | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { words, id, files, went } = value as Record<string, unknown>;
  if (typeof words !== "string" || words.length > NOTE_MAX) return undefined;
  if (typeof id !== "string" || !NOTE_ID.test(id)) return undefined;
  const attached = draftFilesOf(files);
  if (words === "" && attached.length === 0) return undefined;
  return {
    words,
    id,
    ...(attached.length === 0 ? {} : { files: attached }),
    ...(went === true ? { went } : {}),
  };
}

/** The task's notes on their way, each with the name it is kept under. */
function notesAt(
  space: string,
  task: string,
): { readonly name: string; readonly note: NoteRequest }[] {
  const prefix = notePrefix(space, task);
  return browserKept
    .names(`${prefix}.`)
    .sort()
    .flatMap((name) => {
      const note = noteOf(browserKept.json(name));
      return note !== undefined && name === `${prefix}.${note.id}` ? [{ name, note }] : [];
    });
}

/** The task's notes on their way, in a fixed order. */
export function readNotes(space: string, task: string): NoteRequest[] {
  return notesAt(space, task).map(({ note }) => note);
}

/**
 * Keeps a note as it is sent: its answer, or the person, lets it go (`letGo`). False when it does
 * not read back as kept, too long with its files' names: then nothing is kept.
 */
export function keepNote(space: string, task: string, note: NoteRequest): boolean {
  const name = `${notePrefix(space, task)}.${note.id}`;
  keep(name, JSON.stringify(note));
  if (readNotes(space, task).some((kept) => kept.id === note.id)) return true;
  keep(name, undefined);
  return false;
}

/** The file `id`, beside the task's draft or in one of its notes on their way. */
export function readFile(space: string, task: string, id: string): DraftFile | undefined {
  return [
    ...readDraftFiles(space, task),
    ...readNotes(space, task).flatMap((n) => n.files ?? []),
  ].find((file) => file.id === id);
}

/** Changes the file `id` with `to`, wherever the task keeps it: beside its draft, or in a note. */
export function changeFile(
  space: string,
  task: string,
  id: string,
  to: (file: DraftFile) => DraftFile,
): void {
  const swap = (files: readonly DraftFile[]) =>
    files.map((file) => (file.id === id ? to(file) : file));
  const draft = readDraftFiles(space, task);
  if (draft.some((file) => file.id === id)) keepDraftFiles(space, task, swap(draft));
  for (const note of readNotes(space, task)) {
    if (note.files?.some((file) => file.id === id) === true) {
      keepNote(space, task, { ...note, files: swap(note.files) });
    }
  }
}

/** The task's notes on their way, as this tab and the others change them. */
export function useNotes(space: string, task: string): readonly NoteRequest[] {
  const kept = useSyncExternalStore(onUnsent, () => JSON.stringify(readNotes(space, task)));
  return useMemo(() => JSON.parse(kept) as NoteRequest[], [kept]);
}

// A title being typed. Each tab keeps its own under its own name: a tab writes only what it
// typed, so a second tab on the same task never takes or erases the first one's words.

export interface TitleDraft {
  /** What the person typed. */
  readonly typed: string;
  /** The title when the editor opened: one changed since is someone else's, shown as such. */
  readonly title: string;
  /** Where the page was when the editor opened: the save's base. */
  readonly base?: string;
}

/** A kept title of the task, this tab's or another's. */
export interface KeptTitle {
  readonly tab: string;
  readonly draft: TitleDraft;
  /** This tab typed it. */
  readonly mine: boolean;
}

const TAB_NAME = /^[a-z0-9]{1,16}$/u;

/**
 * This tab's name for its titles and its refused edits: its reload finds them again. A browser
 * copies a tab's storage into a duplicate of it, so the name is out of that storage while the page
 * lives and goes back only as the page leaves: a copy finds none and is a tab of its own, which
 * never takes the original's words for its own.
 */
const TAB = ((): string => {
  const known = tabKept.read("tab");
  const name =
    known !== undefined && TAB_NAME.test(known)
      ? known
      : Math.random().toString(36).slice(2, 12) || "tab";
  tabKept.keep("tab", undefined);
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", () => {
      tabKept.keep("tab", name);
    });
    // Back from the back-forward cache, the page lives on.
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) tabKept.keep("tab", undefined);
    });
  }
  return name;
})();

function titleOf(value: unknown): TitleDraft | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { typed, title, base } = value as Partial<Record<keyof TitleDraft, unknown>>;
  if (typeof typed !== "string" || typed.length > TITLE_MAX || typeof title !== "string") {
    return undefined;
  }
  return { typed, title, ...(typeof base === "string" ? { base } : {}) };
}

/** What this tab typed in the task's title, if it kept any. */
export function readTitleDraft(space: string, task: string): TitleDraft | undefined {
  return titleOf(browserKept.json(titlePrefix(space, task) + TAB));
}

/** Keeps what this tab's title editor holds; undefined when it holds nothing unsent. */
export function keepTitleDraft(space: string, task: string, draft: TitleDraft | undefined): void {
  keep(titlePrefix(space, task) + TAB, draft === undefined ? undefined : JSON.stringify(draft));
}

/** Every title kept for the task, this tab's first. */
export function keptTitles(space: string, task: string): KeptTitle[] {
  const prefix = titlePrefix(space, task);
  return browserKept
    .names(prefix)
    .map((name) => name.slice(prefix.length))
    .filter((tab) => TAB_NAME.test(tab))
    .flatMap((tab) => {
      const draft = titleOf(browserKept.json(prefix + tab));
      return draft === undefined ? [] : [{ tab, draft, mine: tab === TAB }];
    })
    .sort((a, b) => Number(b.mine) - Number(a.mine) || (a.tab < b.tab ? -1 : 1));
}

/** The task's kept titles, as this tab and the others change them. */
export function useKeptTitles(space: string, task: string): readonly KeptTitle[] {
  const [kept, setKept] = useState(() => keptTitles(space, task));
  useEffect(() => {
    const read = () => {
      const next = keptTitles(space, task);
      setKept((known) => (JSON.stringify(known) === JSON.stringify(next) ? known : next));
    };
    read();
    return onUnsent(read);
  }, [space, task]);
  return kept;
}

/**
 * The title of something new being typed: a subtask under a task, a page on a project, an area or
 * the space. It belongs to the tab, so a window that closes, a frame that goes or a reload finds
 * the field open again with its words.
 */
const newTitleName = (space: string, kind: "step" | "page", owner: string) =>
  `new.${kind}.${space}.${owner}`;

/** What this tab typed as the title of a new `kind` under `owner`, if it kept any. */
export function readNewTitle(
  space: string,
  kind: "step" | "page",
  owner: string,
): string | undefined {
  const typed = tabKept.read(newTitleName(space, kind, owner));
  return typed !== undefined && typed.length <= TITLE_MAX ? typed : undefined;
}

/** Keeps the title being typed; empty or undefined lets it go. */
export function keepNewTitle(
  space: string,
  kind: "step" | "page",
  owner: string,
  typed: string | undefined,
): void {
  tabKept.keep(newTitleName(space, kind, owner), typed === "" ? undefined : typed);
}

// A text being typed in place of a task's own: its brief, its description, or the words of a note or
// a log entry. Each tab keeps its own, as for a title, under the text's part and the tab's name.
// Words the service refused are kept apart, not saved, until the person copies or discards them:
// the editor opens again on the text as it is now, and a new draft never takes their place.

/**
 * What a text editor corrects: a task's brief, its description, who it waits on, or an entry by
 * reference (n3, l4); a page's title, brief or body, a node's brief, description or text for
 * agents, an agent's routine's words, and the answer to the question of a run (`reply_<run>`,
 * Reply.tsx). Each is kept under its owner's ID: the task's, the page's or the node's.
 */
export type TextPart =
  | "blocked_on"
  | `${"n" | "l"}${number}`
  | "title"
  | "brief"
  | "body"
  | "description"
  | "for_agents"
  | "words"
  | "schedule"
  | `reply_${string}`;

const PART =
  /^(?:blocked_on|[nl][1-9][0-9]{0,5}|title|brief|body|description|for_agents|words|schedule|reply_ru_[0-9a-z]{26})$/u;

const isTextPart = (value: string): value is TextPart => PART.test(value);

export interface TextDraft {
  /** What the person typed. */
  readonly typed: string;
  /** The words when the editor opened. */
  readonly before: string;
  /** Where the page was when the editor opened: the save's base. */
  readonly base?: string;
}

function textOf(value: unknown): TextDraft | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { typed, before, base } = value as Partial<Record<keyof TextDraft, unknown>>;
  if (typeof typed !== "string" || typed.length > TEXT_MAX || typeof before !== "string") {
    return undefined;
  }
  return { typed, before, ...(typeof base === "string" ? { base } : {}) };
}

const REFUSED = "refused";

const textName = (space: string, owner: string, part: TextPart, tab = TAB, refused = false) =>
  `${textPrefix(space, owner)}${part}.${tab}${refused ? `.${REFUSED}` : ""}`;

/** What this tab typed in place of the text `part` of `owner`, if it kept any. */
export function readTextDraft(space: string, owner: string, part: TextPart): TextDraft | undefined {
  return textOf(browserKept.json(textName(space, owner, part)));
}

/** Keeps what this tab's editor of `part` holds; undefined when it holds nothing unsent. */
export function keepTextDraft(
  space: string,
  owner: string,
  part: TextPart,
  draft: TextDraft | undefined,
): void {
  keep(textName(space, owner, part), draft === undefined ? undefined : JSON.stringify(draft));
}

/** Keeps words of this tab's that the service refused for `part`: not saved, until let go. */
export function keepRefusedText(
  space: string,
  owner: string,
  part: TextPart,
  draft: TextDraft,
): void {
  keep(textName(space, owner, part, TAB, true), JSON.stringify(draft));
}

interface KeptText {
  readonly part: TextPart;
  readonly tab: string;
  readonly draft: TextDraft;
  /** The service refused these words: they wait as not saved. */
  readonly refused: boolean;
}

/** Every text kept for `owner`, of every tab, with its part. */
function keptTexts(space: string, owner: string): KeptText[] {
  const prefix = textPrefix(space, owner);
  return browserKept
    .names(prefix)
    .sort()
    .flatMap((name) => {
      const [part = "", tab = "", flag, ...rest] = name.slice(prefix.length).split(".");
      if (rest.length > 0 || !isTextPart(part) || !TAB_NAME.test(tab)) return [];
      if (flag !== undefined && flag !== REFUSED) return [];
      const draft = textOf(browserKept.json(name));
      return draft === undefined ? [] : [{ part, tab, draft, refused: flag === REFUSED }];
    });
}

/** Who keeps the pictures of `owner`'s text `part` beside its drafts (files/textPictures.tsx). */
export const textHolder = (owner: string, part: TextPart): string => `${owner}.${part}`;

/** Lets go of the pictures of `owner`'s text `part` that no draft of it, of any tab, still names. */
function prunePictures(space: string, owner: string, part: TextPart): void {
  const holder = textHolder(owner, part);
  const files = readDraftFiles(space, holder);
  if (files.length === 0) return;
  const named = keptTexts(space, owner)
    .filter((text) => text.part === part)
    .map((text) => text.draft.typed)
    .join("\n");
  const left = shownFiles(named, files);
  if (left.length !== files.length) keepDraftFiles(space, holder, left);
}

/** Words kept for `part` of `owner` outside an open editor: what the service refused, and drafts. */
export interface KeptWords {
  readonly tab: string;
  readonly typed: string;
  /** The service refused them: not saved. Else a draft, kept by Escape or by a tab that went. */
  readonly refused: boolean;
  /** This tab's own draft, which its pen opens on. */
  readonly mine: boolean;
}

/** The words kept for `part` of `owner`, of every tab, refused or a draft, as they come and go. */
export function useKeptTexts(space: string, owner: string, part: TextPart): readonly KeptWords[] {
  const kept = useSyncExternalStore(onUnsent, () =>
    JSON.stringify(
      keptTexts(space, owner)
        .filter((text) => text.part === part)
        .map(({ tab, draft, refused }) => ({
          tab,
          typed: draft.typed,
          refused,
          mine: !refused && tab === TAB,
        })),
    ),
  );
  return useMemo(() => JSON.parse(kept) as KeptWords[], [kept]);
}

/**
 * The page is going away (a reload, a close): a browser may take focus from a field then, and that
 * is no leaving of it. A navigation that did not happen ends with the person's next key or pointer.
 */
let unloading = false;
if (typeof window !== "undefined") {
  const going = () => {
    unloading = true;
  };
  const staying = () => {
    unloading = false;
  };
  window.addEventListener("beforeunload", going);
  window.addEventListener("pagehide", going);
  window.addEventListener("pageshow", staying);
  window.addEventListener("pointerdown", staying, { capture: true });
  window.addEventListener("keydown", staying, { capture: true });
}

export const pageLeaving = (): boolean => unloading;

// A field edit the service did not take, each under its own ID: two tabs whose edits of one field
// are both refused keep both. The tab's edits (edit/edits.ts) hold their own and hand them to the
// keeper; what is kept is the edit's source, never its request: the change is built again the one
// way a control builds it (`changeOf`), so a value read back is only ever one a control could have
// made.

const FIELDS: ReadonlySet<string> = new Set<Field>([
  "title",
  "brief",
  "status",
  "inbox",
  "priority",
  "effort",
  "due",
  "blocked_on",
  "under",
  "focus",
]);

const TASK_ID = /^[a-z]{1,4}_[0-9a-z]{1,64}$/u;
const REF = /^[A-Za-z0-9_-]{1,64}$/u;
const AS_OF = /^\d{1,16}\.\d{1,16}\.[0-9a-z]{1,64}$/u;

/** An edit as it is kept: undefined for one that cannot be built again. */
function keptOf(unsaved: Unsaved): string | undefined {
  const source = unsaved.change.source;
  if (source === undefined) return undefined;
  return JSON.stringify({
    id: unsaved.id,
    tab: TAB,
    task: unsaved.task,
    ref: unsaved.ref,
    field: unsaved.field,
    reason: unsaved.reason,
    ...(unsaved.base === undefined ? {} : { base: unsaved.base }),
    ...(unsaved.by === undefined ? {} : { by: unsaved.by }),
    ...(unsaved.at === undefined ? {} : { at: unsaved.at }),
    source,
  });
}

/** A kept edit, read by its shape. */
export function unsavedOf(value: unknown): Unsaved | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { id, task, ref, field, reason, base, by, at, source } = value as Record<string, unknown>;
  if (typeof id !== "string" || !NOTE_ID.test(id)) return undefined;
  if (typeof task !== "string" || !TASK_ID.test(task)) return undefined;
  if (typeof ref !== "string" || !REF.test(ref)) return undefined;
  if (typeof field !== "string" || !FIELDS.has(field)) return undefined;
  if (reason !== "conflict" && reason !== "failed") return undefined;
  if (base !== undefined && (typeof base !== "string" || !AS_OF.test(base))) return undefined;
  if (by !== undefined && (typeof by !== "string" || by.length > 200)) return undefined;
  if (at !== undefined && (typeof at !== "number" || !Number.isFinite(at))) return undefined;
  const change = changeOf(source);
  if (change === undefined || !change.fields.includes(field as Field)) return undefined;
  return {
    id,
    task,
    ref,
    field: field as Field,
    change,
    reason,
    ...(base === undefined ? {} : { base }),
    ...(by === undefined ? {} : { by }),
    ...(at === undefined ? {} : { at }),
  };
}

/** A kept edit as the browser holds it: the edit and its exact value. */
export interface KeptEdit {
  readonly unsaved: Unsaved;
  readonly value: string;
}

/** The edit kept under `name`, if it is one of ours, with the tab that kept it. */
function editAt(space: string, name: string): (KeptEdit & { readonly tab?: string }) | undefined {
  const value = browserKept.read(name);
  const json = browserKept.json(name);
  const unsaved = unsavedOf(json);
  if (value === undefined || unsaved === undefined) return undefined;
  if (editName(space, unsaved.task, unsaved.field, unsaved.id) !== name) return undefined;
  const { tab } = json as { tab?: unknown };
  return { unsaved, value, ...(typeof tab === "string" && TAB_NAME.test(tab) ? { tab } : {}) };
}

/** Every edit kept for `space`, of every tab, in a fixed order. */
function keptEditsOf(space: string): KeptEdit[] {
  return editNames(space)
    .sort()
    .flatMap((name) => {
      const kept = editAt(space, name);
      return kept === undefined ? [] : [{ unsaved: kept.unsaved, value: kept.value }];
    });
}

/**
 * The tab's edits that wait, kept for the browser per space. A tab writes only the edits it made,
 * and changes or removes one only while the browser still holds what the tab kept there. An edit
 * another tab kept is never this tab's: it is listed (`useKeptEdits`), and
 * the person copies or discards it.
 */
export function unsavedKeeper(space: string): UnsavedKeeper {
  /** What this tab kept or took on, by name, with the value it kept or read. */
  let known = new Map<string, { readonly unsaved: Unsaved; readonly value: string | undefined }>();
  return {
    load() {
      const found: Unsaved[] = [];
      const fields = new Set<string>();
      for (const name of editNames(space).sort()) {
        const kept = editAt(space, name);
        // Not one of ours: it is removed, so it is never read again as anything.
        if (kept === undefined) {
          browserKept.keep(name, undefined);
          continue;
        }
        // This tab's own from before a reload, one per field. A copy of this tab keeps the others.
        const { unsaved, value, tab } = kept;
        const field = `${unsaved.task}.${unsaved.field}`;
        if (tab !== TAB || fields.has(field)) continue;
        fields.add(field);
        found.push(unsaved);
        known.set(name, { unsaved, value });
      }
      return found;
    },
    save(unsaved) {
      const next = new Map<
        string,
        { readonly unsaved: Unsaved; readonly value: string | undefined }
      >();
      for (const each of new Set(unsaved.values())) {
        const name = editName(space, each.task, each.field, each.id);
        const before = known.get(name)?.value;
        const value = keptOf(each);
        // New, or the same edit refused again: written only over what this tab kept there.
        if (value !== before && browserKept.read(name) === before) {
          browserKept.keep(name, value);
          next.set(name, { unsaved: each, value });
        } else next.set(name, { unsaved: each, value: before });
      }
      for (const [name, { value }] of known) {
        if (!next.has(name) && browserKept.read(name) === value) browserKept.keep(name, undefined);
      }
      known = next;
      tell();
    },
    onGone(listener) {
      return onUnsent(() => {
        for (const [name, { unsaved, value }] of known) {
          if (value === undefined || browserKept.read(name) !== undefined) continue;
          known.delete(name);
          listener(unsaved);
        }
      });
    },
  };
}

// A check-off, a reopen, a move to or from the Trash, an undo or a redo that waited behind another
// request when a page went (edit/edits.ts): kept for the browser under its task and request ID, and
// shown on the task with Try again and Discard until the service decided it or the person let it
// go. Nothing here is sent by itself; two tabs that try one again are applied once, by its ID.

const actionPrefix = (space: string, task = "") =>
  `action.${space}.${task === "" ? "" : `${task}.`}`;
const COMMIT = /^op_[0-9a-z]{26}$/u;
const LIFECYCLE: ReadonlySet<string> = new Set(["finish", "reopen", "trash", "restore"]);

/** A kept action, read by its shape. */
function actionOf(value: unknown): KeptAction | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { kind, request, task, ref, base, commit, of } = value as Record<string, unknown>;
  if (typeof request !== "string" || !NOTE_ID.test(request)) return undefined;
  if (typeof task !== "string" || !TASK_ID.test(task)) return undefined;
  if (typeof ref !== "string" || !REF.test(ref)) return undefined;
  const on = { request, task, ref };
  if (typeof kind === "string" && LIFECYCLE.has(kind)) {
    if (base !== undefined && (typeof base !== "string" || !AS_OF.test(base))) return undefined;
    const lifecycle = kind as "finish" | "reopen" | "trash" | "restore";
    return { kind: lifecycle, ...on, ...(base === undefined ? {} : { base }) };
  }
  if (kind !== "undo" && kind !== "redo") return undefined;
  if (typeof commit === "string" && COMMIT.test(commit) && of === undefined) {
    return { kind, ...on, commit };
  }
  if (kind === "undo" && typeof of === "string" && NOTE_ID.test(of) && commit === undefined) {
    return { kind, ...on, of };
  }
  return undefined;
}

/** The actions kept for `task`, or for the whole space, each with its name. */
function actionsAt(
  space: string,
  task = "",
): { readonly name: string; readonly action: KeptAction }[] {
  return browserKept
    .names(actionPrefix(space, task))
    .sort()
    .flatMap((name) => {
      const action = actionOf(browserKept.json(name));
      return action !== undefined && name === actionPrefix(space, action.task) + action.request
        ? [{ name, action }]
        : [];
    });
}

/** Lets go of the kept action with this request ID, wherever it is kept in the space. */
export function letGoAction(space: string, request: string): void {
  for (const name of browserKept.names(actionPrefix(space))) {
    if (name.endsWith(`.${request}`)) keep(name, undefined);
  }
}

/** Where the edits of `space` keep an action whose page goes before it is sent. */
export function actionKeeper(space: string): ActionKeeper {
  return {
    keep(action) {
      keep(actionPrefix(space, action.task) + action.request, JSON.stringify(action));
    },
    done(request) {
      letGoAction(space, request);
    },
    settle(task) {
      settleActions(space, task);
    },
  };
}

/** The actions kept for a task, of every tab. */
export function keptActions(space: string, task: string): KeptAction[] {
  return actionsAt(space, task).map(({ action }) => action);
}

/** What a kept action needs to know of its task: where it is now. */
export interface TaskState {
  readonly id: string;
  readonly lifecycle: string;
  readonly deleted_at?: number | undefined;
}

/**
 * Whether the task already is as a kept action asked: a check-off of a finished task, a reopen of
 * an open one, a move to the Trash of one in it, a restore of one out of it. An undo or a redo has
 * no such test: it waits for the person.
 */
function alreadyDone(action: KeptAction, task: TaskState): boolean {
  switch (action.kind) {
    case "finish":
      return task.lifecycle !== "active";
    case "reopen":
      return task.lifecycle === "active";
    case "trash":
      return task.deleted_at !== undefined;
    case "restore":
      return task.deleted_at === undefined;
    default:
      return false;
  }
}

/** Lets go of the task's kept actions that its state already is. */
function settleActions(space: string, task: TaskState): void {
  for (const action of keptActions(space, task.id)) {
    if (alreadyDone(action, task)) letGoAction(space, action.request);
  }
}

/**
 * The actions kept for a task, of every tab, as they come and go: those its state already is are
 * not shown, and go. While this tab's own write of the task is on its way (`sending`), the state on
 * screen is that write's, not yet the task's: nothing is judged by it.
 */
export function useKeptActions(
  space: string,
  task: TaskState,
  sending = false,
): readonly KeptAction[] {
  const kept = useSyncExternalStore(onUnsent, () => JSON.stringify(keptActions(space, task.id)));
  const { id, lifecycle, deleted_at } = task;
  const all = useMemo(() => JSON.parse(kept) as KeptAction[], [kept]);
  const due = useMemo(
    () =>
      sending ? all : all.filter((action) => !alreadyDone(action, { id, lifecycle, deleted_at })),
    [all, sending, id, lifecycle, deleted_at],
  );
  useEffect(() => {
    if (due.length < all.length) settleActions(space, { id, lifecycle, deleted_at });
  }, [due, all, space, id, lifecycle, deleted_at]);
  return due;
}

// Every kind together: what the foot of the Trash lists, and the one way to let a value go.

/** One kept value: its task, its kind and the exact value. */
export type Unsent =
  | { readonly kind: "draft"; readonly key: string; readonly task: string; readonly text: string }
  | {
      readonly kind: "note";
      readonly key: string;
      readonly task: string;
      readonly text: string;
      /** The note's request ID: its value. */
      readonly id: string;
    }
  | {
      readonly kind: "title";
      readonly key: string;
      readonly task: string;
      readonly text: string;
      /** The tab that typed it. */
      readonly tab: string;
    }
  | {
      readonly kind: "text";
      readonly key: string;
      readonly task: string;
      readonly part: TextPart;
      readonly text: string;
      /** The tab that typed it. */
      readonly tab: string;
      /** The service refused it. */
      readonly refused: boolean;
    }
  | {
      readonly kind: "edit";
      readonly key: string;
      readonly task: string;
      /** The person's value as words: their own text, or a message. */
      readonly shown: Words;
      readonly field: Field;
      readonly ref: string;
      /** The edit's own ID. */
      readonly id: string;
      /** The edit as kept: its value. */
      readonly value: string;
    };

const after = (prefix: string): string[] =>
  browserKept.names(prefix).map((name) => name.slice(prefix.length));
/** The task of a title's or a note's name, which ends in its tab or its request ID. */
const taskOf = (rest: string): string => rest.slice(0, Math.max(0, rest.lastIndexOf(".")));
/** The task of an edit's name, which its field and ID follow. */
const editTask = (rest: string): string => rest.split(".")[0] ?? "";

/** Every kept value of `space`, of every task and kind. */
export function unsentOf(space: string): Unsent[] {
  const out: Unsent[] = [];
  for (const task of after(`draft.${space}.`)) {
    const text = readDraft(space, task);
    if (wordsOf(text) !== "") out.push({ kind: "draft", key: `${task}:draft`, task, text });
  }
  for (const task of new Set(after(`note.${space}.`).map(taskOf))) {
    for (const note of readNotes(space, task)) {
      out.push({
        kind: "note",
        key: `${task}:note:${note.id}`,
        task,
        text: note.words,
        id: note.id,
      });
    }
  }
  for (const task of new Set(after(`title.${space}.`).map(taskOf))) {
    if (task === "") continue;
    for (const { tab, draft } of keptTitles(space, task)) {
      if (draft.typed.trim() === "") continue;
      out.push({ kind: "title", key: `${task}:title:${tab}`, task, text: draft.typed, tab });
    }
  }
  for (const task of new Set(after(`text.${space}.`).map(editTask))) {
    if (task === "") continue;
    for (const { part, tab, draft, refused } of keptTexts(space, task)) {
      if (draft.typed.trim() === "") continue;
      const key = `${task}:${part}:${tab}${refused ? ":refused" : ""}`;
      out.push({ kind: "text", key, task, part, text: draft.typed, tab, refused });
    }
  }
  for (const { unsaved, value } of keptEditsOf(space)) {
    out.push({
      kind: "edit",
      key: `${unsaved.task}:${unsaved.field}:${unsaved.id}`,
      task: unsaved.task,
      shown: unsaved.change.shown,
      field: unsaved.field,
      ref: unsaved.ref,
      id: unsaved.id,
      value,
    });
  }
  return out;
}

/** The edits kept for a task's field, of every tab, kept current as they come and go. */
export function useKeptEdits(space: string, task: string, field: Field): readonly KeptEdit[] {
  const values = useSyncExternalStore(onUnsent, () =>
    JSON.stringify(
      keptEditsOf(space)
        .filter(({ unsaved }) => unsaved.task === task && unsaved.field === field)
        .map(({ value }) => value),
    ),
  );
  return useMemo(
    () =>
      (JSON.parse(values) as string[]).flatMap((value) => {
        const unsaved = unsavedOf(JSON.parse(value));
        return unsaved === undefined ? [] : [{ unsaved, value }];
      }),
    [values],
  );
}

/** Every kept value of `space`, kept current as this tab and the others change them. */
export function useUnsent(space: string): readonly Unsent[] {
  const [words, setWords] = useState(() => unsentOf(space));
  useEffect(() => {
    const read = () => {
      const next = unsentOf(space);
      setWords((known) => (JSON.stringify(known) === JSON.stringify(next) ? known : next));
    };
    read();
    return onUnsent(read);
  }, [space]);
  return words;
}

/** A value a caller holds: what it shows, or what it sent and the service now holds. */
export type Held =
  /**
   * With `files`, the IDs of the files that went with the text: the others stay, and the text goes
   * only while each chip in it still names one of them.
   */
  | {
      readonly kind: "draft";
      readonly task: string;
      readonly text: string;
      readonly files?: readonly string[];
    }
  | { readonly kind: "note"; readonly task: string; readonly id: string }
  /** Without `tab`, this tab's. */
  | { readonly kind: "title"; readonly task: string; readonly text: string; readonly tab?: string }
  | {
      readonly kind: "text";
      readonly task: string;
      readonly part: TextPart;
      readonly text: string;
      readonly tab?: string;
      readonly refused?: boolean;
    }
  | {
      readonly kind: "edit";
      readonly task: string;
      readonly field: Field;
      readonly id: string;
      readonly value: string;
    };

/** Lets go of `held`, while it is still the value kept: a newer one, from anywhere, stays. */
export function letGo(space: string, held: Held): void {
  switch (held.kind) {
    case "draft": {
      const went = held.files;
      const files = readDraftFiles(space, held.task);
      const same =
        readDraft(space, held.task) === held.text &&
        (went === undefined ||
          shownFiles(held.text, files)
            .filter((file) => file.inline)
            .every((file) => went.includes(file.id)));
      if (went !== undefined && went.length > 0) {
        keepDraftFiles(
          space,
          held.task,
          files.filter((file) => !went.includes(file.id)),
        );
      }
      if (!same) return;
      if (went === undefined) keepDraftFiles(space, held.task, []);
      keep(draftName(space, held.task), undefined);
      return;
    }
    case "note":
      for (const { name, note } of notesAt(space, held.task)) {
        if (note.id === held.id) keep(name, undefined);
      }
      return;
    case "title": {
      const name = titlePrefix(space, held.task) + (held.tab ?? TAB);
      if (titleOf(browserKept.json(name))?.typed === held.text) keep(name, undefined);
      return;
    }
    case "text": {
      const name = textName(space, held.task, held.part, held.tab, held.refused);
      if (textOf(browserKept.json(name))?.typed !== held.text) return;
      keep(name, undefined);
      prunePictures(space, held.task, held.part);
      return;
    }
    case "edit": {
      const name = editName(space, held.task, held.field, held.id);
      if (browserKept.read(name) === held.value) keep(name, undefined);
      return;
    }
  }
}

/** The tasks of `space` with anything kept, under whatever name. */
export function unsentTasks(space: string): string[] {
  const tasks = [
    ...after(`draft.${space}.`),
    ...after(`note.${space}.`).map(taskOf),
    ...after(`title.${space}.`).map(taskOf),
    ...after(`text.${space}.`).map(editTask),
    ...after(editPrefix(space)).map(editTask),
    ...after(actionPrefix(space)).map(editTask),
  ];
  return [...new Set(tasks.filter((task) => task !== ""))];
}

/** Lets go of everything kept under `task`: a name that is no task's at all (leftovers.ts). */
export function forgetTask(space: string, task: string): void {
  browserKept.keep(draftName(space, task), undefined);
  for (const name of [
    filesName(space, task),
    ...browserKept.names(`${filesName(space, task)}.`),
    ...browserKept.names(`${notePrefix(space, task)}.`),
  ]) {
    browserKept.keep(name, undefined);
  }
  for (const name of [
    ...browserKept.names(titlePrefix(space, task)),
    ...browserKept.names(textPrefix(space, task)),
  ]) {
    browserKept.keep(name, undefined);
  }
  for (const name of [
    ...browserKept.names(`${editPrefix(space)}${task}.`),
    ...browserKept.names(actionPrefix(space, task)),
  ]) {
    browserKept.keep(name, undefined);
  }
  tell();
}
