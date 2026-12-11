// The files a person adds to the prompt bar, until the note or the run that attaches them. Each is
// uploaded at once and kept beside the draft (unsent.ts) by its upload, so a reload brings it back.
// Each file is known by its own ID from the moment it is added: its upload, its small copy, its
// removal and a second try all name it, so what ends late for a file taken out reaches no other.
// The draft's text names a pasted file where its chip stands, as `[](attachment:<slot>)`: its slot
// is its own for as long as the draft lasts, so an undo that brings a chip back finds its file. A
// pasted file goes when its chip goes; a dropped or picked one stands above the text alone. What is
// sent names each file by its place among the files sent, with its name, as storage reads it.
import { fileReferences, replaceReferences } from "@ttasks/contracts/file-references";
import { FILE_NAME_CHARS } from "@ttasks/contracts/limits";
import {
  isPictureType,
  measure,
  pictureType,
  TYPE_BYTES,
  type Pixels,
} from "@ttasks/contracts/pictures";
import type { Upload, UploadedFile } from "../api.ts";

/** A file in the prompt bar. */
export interface DraftFile {
  /** The file's own: a file attached again, or the same file added twice, has another. */
  readonly id: string;
  /** Its number in the draft's text, never another file's while the draft lasts. */
  readonly slot: number;
  readonly name: string;
  /** As the browser typed it. */
  readonly type: string;
  readonly size: number;
  /** Pasted: its chip stands in the text, and it goes when the chip goes. */
  readonly inline: boolean;
  /** A picture's small copy, a `data:` address: what the bar shows of it, also after a reload. */
  readonly thumb?: string;
  /** A picture's size as storage will read it, so its box stands before it is saved. */
  readonly width?: number;
  readonly height?: number;
  /** Where the store holds it, once uploaded. */
  readonly upload?: Upload;
}

/** What the text names a file by while it is a draft: its slot, without a label. */
export const chipText = (slot: number): string => `[](attachment:${String(slot)})`;

/** The slots of the files whose chips stand in `text`. */
function chipSlots(text: string): Set<number> {
  const slots = new Set<number>();
  for (const { target } of fileReferences(text)) {
    if (/^\d+$/u.test(target)) slots.add(Number(target));
  }
  return slots;
}

/** The files a draft holds: each one dropped or picked, and each pasted one whose chip is there. */
export function shownFiles<F extends DraftFile>(text: string, files: readonly F[]): F[] {
  const chips = chipSlots(text);
  return files.filter((file) => !file.inline || chips.has(file.slot));
}

/** The slot the next file takes. */
export const nextSlot = (files: readonly DraftFile[]): number =>
  files.reduce((top, file) => Math.max(top, file.slot), 0) + 1;

/** A label the reference recogniser reads whole, or none: a name with brackets is said by the file. */
export const labelOf = (name: string): string => (/^[^[\]\n]{0,500}$/u.test(name) ? name : "");

/**
 * The words and the files a draft sends: each chip becomes `![name](attachment:N)`, or `[name](…)`
 * for a file that is not a picture, N the file's place among those sent.
 */
export function sending(
  words: string,
  files: readonly DraftFile[],
): { readonly words: string; readonly uploads: UploadedFile[] } {
  const sent = shownFiles(words, files);
  const place = new Map(sent.map((file, i) => [file.slot, { file, n: i + 1 }]));
  return {
    words: replaceReferences(words, ({ target }) => {
      const at = /^\d+$/u.test(target) ? place.get(Number(target)) : undefined;
      if (at === undefined) return undefined;
      const bang = isPictureType(at.file.type) ? "!" : "";
      return `${bang}[${labelOf(at.file.name)}](attachment:${String(at.n)})`;
    }),
    uploads: sent.flatMap(({ upload, name }) =>
      upload === undefined ? [] : [{ ...upload, name }],
    ),
  };
}

/** A draft's text as a person reads it: each chip as its file's name. */
export const readable = (text: string, files: readonly { slot: number; name: string }[]): string =>
  replaceReferences(text, ({ target }) => files.find((file) => String(file.slot) === target)?.name);

/** Words as sent, as a person reads them: each file by its name. */
export const readableSent = (
  words: string,
  files: readonly { readonly name: string }[] = [],
): string =>
  readable(
    words,
    files.map(({ name }, i) => ({ slot: i + 1, name })),
  );

/** The place in the files sent of the one the store no longer held, from the write's refusal. */
export function lostUpload(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const { code, data } = error as { code?: unknown; data?: unknown };
  if (code !== "not_found" || typeof data !== "object" || data === null) return undefined;
  const { field, issues } = data as { field?: unknown; issues?: unknown };
  const issue = Array.isArray(issues) ? (issues[0] as { path?: unknown } | undefined) : undefined;
  for (const path of [field, issue?.path]) {
    const at = typeof path === "string" ? /^uploads\.(\d+)$/u.exec(path)?.[1] : undefined;
    if (at !== undefined) return Number(at);
  }
  return undefined;
}

/** A long name shortened in its middle, so its start and its extension stay. */
export function shortName(name: string, most = 36): string {
  const characters = Array.from(name);
  if (characters.length <= most) return name;
  const tail = Math.min(14, Math.ceil((most - 1) / 2));
  return `${characters.slice(0, most - 1 - tail).join("")}…${characters.slice(-tail).join("")}`;
}

/** A file's name as the service keeps it: one line, at most its length. */
export const fileName = (name: string): string =>
  Array.from(name.replace(/[\r\n\t]+/gu, " ").trim() || "file")
    .slice(0, FILE_NAME_CHARS)
    .join("");

/**
 * The files a paste attaches, or none when it is text. A copy of files (in a file manager the
 * clipboard's text is their names), a picture alone, or a picture copied from a page attaches;
 * a rich text that also offers a picture of itself (a word processor's) pastes as text.
 */
export function pastedFiles(data: DataTransfer): File[] {
  const files = [...data.files];
  if (files.length === 0) return [];
  const lines = data
    .getData("text/plain")
    .split(/\r?\n/u)
    .filter((line) => line !== "");
  if (lines.length === 0) return files;
  const names = new Set(files.map((file) => file.name));
  if (lines.every((line) => names.has(line))) return files;
  return onlyPicture(data.getData("text/html"))
    ? files.filter((file) => file.type.startsWith("image/"))
    : [];
}

/**
 * Whether `html` shows a picture and no words, its tags, comments and styles aside. Read as text:
 * the page takes no HTML into a parser of its own (its CSP requires Trusted Types).
 */
const onlyPicture = (html: string): boolean =>
  /<img\b/iu.test(html) &&
  html
    .replace(
      /<!--[\s\S]*?-->|<(style|script|title)\b[\s\S]*?<\/\1\s*>|<[^>]*>|&nbsp;|&#160;/giu,
      "",
    )
    .trim() === "";

/** The longest side of a picture's small copy: twice the bar's preview, for a sharp screen. */
const THUMB_SIDE = 128;
/** A small copy larger than this is not kept: the bar shows the picture's kind instead. */
const THUMB_MOST = 48_000;

/** A picture's small copy as a `data:` address, or none when the browser cannot draw it. */
export async function thumbnail(file: Blob): Promise<string | undefined> {
  if (!isPictureType(file.type)) return undefined;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, THUMB_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const url = canvas.toDataURL("image/webp", 0.8);
    return url.startsWith("data:image/") && url.length <= THUMB_MOST ? url : undefined;
  } catch {
    return undefined;
  }
}

/** A picture's size, read from its bytes as storage reads it: none for any other file. */
export async function pictureSize(file: Blob): Promise<Pixels | undefined> {
  if (!isPictureType(file.type)) return undefined;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = pictureType(bytes.subarray(0, TYPE_BYTES));
    return type === undefined
      ? undefined
      : measure(type, (at, length) => bytes.subarray(at, at + length));
  } catch {
    return undefined;
  }
}

/** A draft's files as kept, read by their shape: what is read back is untrusted. */
const FILE_ID = /^[0-9a-f-]{36}$/u;

export function draftFilesOf(value: unknown): DraftFile[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown): DraftFile[] => {
    if (typeof item !== "object" || item === null) return [];
    const { id, slot, name, type, size, inline, thumb, width, height, upload } = item as Record<
      string,
      unknown
    >;
    if (typeof id !== "string" || !FILE_ID.test(id)) return [];
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1 || slot > 9999) return [];
    if (typeof name !== "string" || name === "" || name.length > FILE_NAME_CHARS) return [];
    if (typeof type !== "string" || type.length > 100) return [];
    if (typeof size !== "number" || !Number.isInteger(size) || size < 0) return [];
    if (typeof inline !== "boolean") return [];
    const kept = uploadOf(upload);
    return [
      {
        id,
        slot,
        name,
        type,
        size,
        inline,
        ...(typeof thumb === "string" && /^data:image\/[a-z]+;base64,/u.test(thumb)
          ? { thumb }
          : {}),
        ...(side(width) && side(height) ? { width, height } : {}),
        ...(kept === undefined ? {} : { upload: kept }),
      },
    ];
  });
}

const side = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 2 ** 31 - 1;

function uploadOf(value: unknown): Upload | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { sha256, size } = value as Record<string, unknown>;
  return typeof sha256 === "string" && /^[0-9a-f]{64}$/u.test(sha256) && typeof size === "number"
    ? { sha256, size }
    : undefined;
}
