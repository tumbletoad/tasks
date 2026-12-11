// Pictures in a text being written: a description, a page's body, the new task's description. A
// picture pasted, dropped on the field or picked is uploaded at once and kept beside the text's
// draft by its slot (barFiles.ts, unsent.ts), and the text names it where the caret stood as
// `![name](attachment:N)`, a line of its own. The save sends the pictures the text still names,
// each numbered by its place among them, and storage gives each its ID in the saved text. Only a
// picture goes in a text: any other file is said and left out.
import { useContext, useEffect, useMemo, useRef, type ClipboardEvent, type DragEvent } from "react";
import { PictureIcon } from "../row/icons.tsx";
import { replaceReferences } from "@ttasks/contracts/file-references";
import { useToast } from "../app/frame.ts";
import type { UploadedFile } from "../api.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { dropBytes, heldBytes, loseUpload, useBar, type BarFile, type Bar } from "./barFiles.ts";
import { isPictureType } from "@ttasks/contracts/pictures";
import { fileName, labelOf, lostUpload, pastedFiles, pictureSize, shownFiles } from "./attach.ts";
import type { DraftPicture } from "./Files.tsx";
import { useFileFacts, type EntryFile } from "./files.ts";

/** What the text names its pictures by in the field: the label is the picture's name. */
const placeText = (name: string, slot: number): string =>
  `![${labelOf(name)}](attachment:${String(slot)})`;

/** Puts `text` at the caret, on a line of its own, and tells the field as typing would. */
function insertAtCaret(area: HTMLTextAreaElement, text: string): void {
  const { selectionStart: at, selectionEnd: end, value } = area;
  const before = value.slice(0, at);
  const after = value.slice(end);
  const piece =
    (before === "" || before.endsWith("\n") ? "" : "\n") +
    text +
    (after === "" || after.startsWith("\n") ? "" : "\n");
  area.setRangeText(piece, at, end, "end");
  area.dispatchEvent(new Event("input", { bubbles: true }));
  area.focus();
}

/**
 * The words with each picture they name by its slot put as `to` says. A slot no picture holds (a
 * reference pasted from another text) stays as its label.
 */
const renumbered = (words: string, to: (slot: number) => string | undefined): string =>
  replaceReferences(words, ({ opening, target }) => {
    if (!/^\d+$/u.test(target)) return undefined;
    const said = to(Number(target));
    return said === undefined ? opening.replace(/^!?\[/u, "") : `${opening}](attachment:${said})`;
  });

/** What a save of the words sends, or why it waits. */
type PictureSave =
  /** A picture the words name is still on its way: the save goes once it is there. */
  | { readonly state: "uploading" }
  /** A picture the words name is not uploaded: its line under the field says what to do. */
  | { readonly state: "waits" }
  | {
      readonly state: "ready";
      readonly words: string;
      readonly uploads: readonly UploadedFile[];
      /** The words as saved, once the save answered with the pictures' IDs. */
      readonly saved: (answer: unknown) => string;
      /** The save went: the pictures are the text's now. */
      readonly went: () => void;
      /** The save was refused because the store lost a picture: it goes again, or is asked for. */
      readonly lost: (error: unknown) => boolean;
    };

export interface PictureField {
  /** The pictures the text names, as their uploads stand. */
  readonly files: readonly BarFile[];
  readonly actions: Bar;
  /** By slot, for the Preview. */
  readonly pictures: ReadonlyMap<number, DraftPicture>;
  /** The field's paste and drop. */
  readonly props: {
    readonly onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
    readonly onDragOver: (event: DragEvent<HTMLTextAreaElement>) => void;
    readonly onDrop: (event: DragEvent<HTMLTextAreaElement>) => void;
  };
  /** Picked pictures, from the picker. */
  readonly add: (list: readonly File[]) => Promise<void>;
  /** The text is gone: so are its pictures. */
  readonly clear: () => void;
  readonly save: (words: string) => PictureSave;
}

/** The pictures of the text `holder` keeps beside its draft, in the field `area` that holds `typed`. */
export function usePictureField(
  space: string,
  holder: string,
  area: { readonly current: HTMLTextAreaElement | null },
  typed: string,
): PictureField {
  const t = useT();
  const say = useToast();
  const { api } = useContext(Session);
  const bar = useBar(api, space, holder, (name) => {
    say(t("attached.tooLarge", { name }));
  });
  const files = useMemo(() => shownFiles(typed, bar.files), [typed, bar.files]);
  const add = async (list: readonly File[]) => {
    const pictures = list.filter((file) => isPictureType(file.type));
    const others = list.filter((file) => !isPictureType(file.type));
    for (const other of others) say(t("text.notPicture", { name: fileName(other.name) }));
    if (pictures.length === 0) return;
    // Read before the picture is placed, so its box in the Preview is the one it keeps when saved.
    const sizes = await Promise.all(pictures.map(pictureSize));
    const slots = bar.add(pictures, true, sizes);
    const named = bar.now();
    const field = area.current;
    if (field === null || slots.length === 0) return;
    insertAtCaret(
      field,
      slots
        .map((slot) => placeText(named.find((file) => file.slot === slot)?.name ?? "", slot))
        .join("\n"),
    );
  };
  // Object URLs of the bytes this tab holds, for the Preview, let go when they change.
  const urls = useRef(new Map<string, string>());
  const pictures = useMemo(() => {
    const out = new Map<number, DraftPicture>();
    for (const file of files) {
      let url = urls.current.get(file.id);
      const bytes = heldBytes(file.id);
      if (url === undefined && bytes !== undefined) {
        url = URL.createObjectURL(bytes);
        urls.current.set(file.id, url);
      }
      out.set(file.slot, {
        name: file.name,
        url: url ?? file.thumb,
        width: file.width,
        height: file.height,
      });
    }
    return out;
  }, [files]);
  useEffect(
    () => () => {
      for (const url of urls.current.values()) URL.revokeObjectURL(url);
      urls.current.clear();
    },
    [],
  );
  const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  return {
    files,
    actions: bar,
    pictures,
    props: {
      onPaste: (event) => {
        const pasted = pastedFiles(event.clipboardData);
        if (pasted.length === 0) return;
        event.preventDefault();
        void add(pasted);
      },
      onDragOver: (event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      },
      onDrop: (event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        void add([...event.dataTransfer.files]);
      },
    },
    add,
    clear: () => {
      const ids = bar.now().map((file) => file.id);
      bar.moved(ids);
      dropBytes(ids);
    },
    save: (words) => {
      const named = shownFiles(words, bar.now());
      if (named.some((file) => file.state === "uploading")) return { state: "uploading" };
      if (named.some((file) => file.upload === undefined)) return { state: "waits" };
      const place = new Map(named.map((file, i) => [file.slot, String(i + 1)]));
      const sent = renumbered(words, (slot) => place.get(slot));
      return {
        state: "ready",
        words: sent,
        uploads: named.flatMap(({ upload, name }) =>
          upload === undefined ? [] : [{ ...upload, name }],
        ),
        saved: (answer) => {
          const ids = (answer as { files?: unknown } | undefined)?.files;
          if (!Array.isArray(ids)) return sent;
          // The saved words and their pictures reach the page together: no box waits for a list.
          const known = new Map<string, EntryFile>();
          named.forEach(({ name, type, size, width, height }, i) => {
            const id: unknown = ids[i];
            if (typeof id === "string") known.set(id, { id, name, type, size, width, height });
          });
          useFileFacts.learn(api, known);
          return replaceReferences(sent, ({ opening, target }) => {
            const id: unknown = /^\d+$/u.test(target) ? ids[Number(target) - 1] : undefined;
            return typeof id === "string" ? `${opening}](attachment:${id})` : undefined;
          });
        },
        went: () => {
          const ids = named.map((file) => file.id);
          bar.moved(ids);
          dropBytes(ids);
        },
        lost: (error) => {
          const at = lostUpload(error);
          const file = at === undefined ? undefined : named[at];
          if (file === undefined) return false;
          loseUpload(api, space, holder, file.id);
          return true;
        },
      };
    },
  };
}

/** The picker: the pictures chosen stand where the caret is. */
export function PickPictures({
  field,
  className,
  onPick,
}: {
  readonly field: PictureField;
  readonly className: string | undefined;
  /** Pictures were chosen, before they go in. */
  readonly onPick?: () => void;
}) {
  const t = useT();
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        data-part="text-picture"
        aria-label={t("text.addPicture")}
        data-tip={t("text.addPicture")}
        // The caret stays where the picture goes.
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onClick={() => picker.current?.click()}
      >
        <PictureIcon />
      </button>
      <input
        ref={picker}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        hidden
        onChange={(event) => {
          onPick?.();
          void field.add([...(event.currentTarget.files ?? [])]);
          event.currentTarget.value = "";
        }}
      />
    </>
  );
}
