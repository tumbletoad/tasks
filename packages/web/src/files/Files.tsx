// Files where they show: a picture a text places stands in it at a calm size, and opens large over
// the page; under an entry's words, each picture its text does not place as a small preview; any
// other file as a chip that saves it, where the text names it or under the words. A picture is
// read once it comes near the screen. A file the space lost shows by name as not available, a
// picture in the box it stood in, and opens nothing. In the Preview of a text being written, a
// picture not yet saved shows from what this tab holds of it.
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as KeyEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { fileReferences } from "@ttasks/contracts/file-references";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { ContextMenu, useRowMenu } from "../app/ContextMenu.tsx";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { CrossIcon, FileIcon, SaveIcon } from "../app/Icons.tsx";
import { Session } from "../context.ts";
import { useT, type Translate } from "../i18n/intl.tsx";
import { is } from "../keys/keymap.ts";
import { FilesOf, InPanel, linkWay, usePanel, usePanelOpen } from "../panel/context.ts";
import { dimMotion } from "../theme/motion.ts";
import css from "./Files.module.css";
import { isLost, isPicture, panelView, readFile, saveBlob, type EntryFile } from "./files.ts";

const styles = classes(css, [
  "strip",
  "pictures",
  "picture",
  "frame",
  "caption",
  "chips",
  "chip",
  "size",
  "thumb",
  "lost",
  "overlay",
  "modal",
  "dialog",
  "big",
  "bar",
  "title",
  "act",
  "said",
  "placed",
  "place",
  "slot",
]);

/** A file's size in the page's words: "189 KB". */
export function sizeWords(bytes: number, t: Translate): string {
  if (bytes < 1000) return t("attached.bytes", { n: bytes });
  if (bytes < 1_000_000) return t("attached.kb", { n: Math.round(bytes / 1000) });
  return t("attached.mb", { n: Math.round(bytes / 100_000) / 10 });
}

type Read =
  | { readonly state: "waiting" }
  | { readonly state: "reading" }
  | { readonly state: "read"; readonly url: string }
  | { readonly state: "lost" }
  | { readonly state: "failed" };

/** How far beyond the screen a picture is read ahead of being scrolled to. */
const NEAR = "300px";

/** Whether the element has come near the screen; once it has, it stays so. */
function useSeen(element: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const target = element.current;
    if (seen || target === null) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: NEAR },
    );
    watch.observe(target);
    return () => {
      watch.disconnect();
    };
  }, [element, seen]);
  return seen;
}

/**
 * The file's bytes at a `blob:` address of its own once `wanted`, let go when the caller goes; a
 * read still under way then is dropped. A sign-in that expired is the page's to say.
 */
function useFileUrl({ id }: EntryFile, wanted: boolean, round = 0): Read {
  const { api, live } = useContext(Session);
  const [read, setRead] = useState<Read>({ state: "waiting" });
  useEffect(() => {
    if (!wanted) return;
    let url: string | undefined;
    let gone = false;
    setRead({ state: "reading" });
    const reading = readFile(api, id);
    reading.blob.then(
      (blob) => {
        if (gone) return;
        url = URL.createObjectURL(blob);
        setRead({ state: "read", url });
      },
      (error: unknown) => {
        if (gone || live.failed(error)) return;
        setRead({ state: isLost(error) ? "lost" : "failed" });
      },
    );
    return () => {
      gone = true;
      reading.leave();
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [api, live, id, wanted, round]);
  return read;
}

/** Saves the file under its name, or says why it could not; `lost` hears a file the space lost. */
function useSave(file: EntryFile, lost?: () => void): () => void {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  return () => {
    readFile(api, file.id).blob.then(
      (blob) => {
        saveBlob(blob, file.name);
      },
      (error: unknown) => {
        if (live.failed(error)) return;
        if (lost !== undefined && isLost(error)) lost();
        else say(t("attached.failed", { name: file.name }));
      },
    );
  };
}

/**
 * A file's ways into the side panel, where it reads there: the command key's click and Enter, and
 * its menu by a right click or the keys. A plain click does `own` (shows a picture large, saves any
 * other file), but in a tab of the panel Markdown and text open beside it, as a link there does.
 */
function useToPanel(
  file: EntryFile,
  home: RefObject<HTMLElement | null>,
  own: () => void,
  save: () => void,
): {
  readonly props: object;
  readonly menu: ReactNode;
  /** A plain click opens it in the panel, beside the tab it stands in. */
  readonly opens: boolean;
} {
  const t = useT();
  const panel = usePanel();
  const open = usePanelOpen();
  const inPanel = useContext(InPanel) !== undefined;
  const owner = useContext(FilesOf);
  const menu = useRowMenu(home);
  const view = panelView(file);
  if (panel === undefined || view === undefined) {
    return { props: { onClick: own }, menu: null, opens: false };
  }
  const thing = { kind: "file", ref: file.id, title: file.name, owner } as const;
  const opens = inPanel && view !== "picture";
  const toPanel = () => {
    open(thing, "panel");
  };
  return {
    props: {
      ...menu.rowProps,
      onClick: (event: MouseEvent) => {
        const way = linkWay(event, true);
        if (way === "panel" || (way === "own" && opens)) toPanel();
        else own();
      },
      onKeyDown: (event: KeyEvent<HTMLElement>) => {
        if (is(event.nativeEvent, "open-in-panel")) {
          event.preventDefault();
          toPanel();
        } else menu.rowProps.onKeyDown(event);
      },
    },
    menu:
      menu.at === undefined ? null : (
        <ContextMenu
          at={menu.at}
          home={home}
          label={file.name}
          onClose={menu.close}
          entries={[
            ...(view === "picture"
              ? [
                  {
                    kind: "action",
                    id: "show",
                    text: t("file.show"),
                    part: "menu-show",
                    run: own,
                  } as const,
                ]
              : []),
            {
              kind: "action",
              id: "panel",
              text: t("panel.dock"),
              part: "menu-panel",
              run: toPanel,
            },
            {
              kind: "action",
              id: "save",
              text: t("attached.saveButton"),
              part: "menu-save",
              run: save,
            },
          ]}
        />
      ),
    opens,
  };
}

/** The class of a file's chip, for a chip drawn in a place of its own. */
export const chipClass = styles.chip;

/**
 * What a file's chip shows: a picture's small copy or the file's icon, its name and its size (or
 * what stands for it).
 */
export function ChipFace({
  name,
  size,
  thumb,
  onBroken,
}: {
  readonly name: string;
  readonly size: string;
  readonly thumb?: string | undefined;
  /** The small copy cannot be drawn. */
  readonly onBroken?: () => void;
}) {
  return (
    <>
      {thumb === undefined ? (
        <FileIcon />
      ) : (
        <img className={styles.thumb} src={thumb} alt="" draggable={false} onError={onBroken} />
      )}
      <span dir="auto">{name}</span>
      <span className={styles.size}>{size}</span>
    </>
  );
}

/** A file the space lost: its name, said as not available, and nothing to press. */
function Lost({ file }: { readonly file: EntryFile }) {
  const t = useT();
  return (
    <span className={`${styles.chip} ${styles.lost}`} data-part="file" data-lost="">
      <ChipFace name={file.name} size={t("attached.lost")} />
    </span>
  );
}

/**
 * A file as a chip: its icon, name and size. A picture shows a small copy of itself and opens
 * large; any other file is saved under its name, as the browser saves a download. One that reads
 * in the side panel also goes there (`useToPanel`).
 */
export function FileChip({ file }: { readonly file: EntryFile }) {
  return isPicture(file) ? <PictureChip file={file} /> : <SaveChip file={file} />;
}

function SaveChip({ file }: { readonly file: EntryFile }) {
  const t = useT();
  const chip = useRef<HTMLButtonElement>(null);
  const [lost, setLost] = useState(false);
  const save = useSave(file, () => {
    setLost(true);
  });
  const ways = useToPanel(file, chip, save, save);
  return (
    <>
      <span className={styles.slot}>
        {lost ? (
          <Lost file={file} />
        ) : (
          <button
            ref={chip}
            type="button"
            className={styles.chip}
            data-part="file"
            data-file={file.id}
            aria-label={t(ways.opens ? "attached.open" : "attached.save", {
              name: file.name,
              size: sizeWords(file.size, t),
            })}
            {...ways.props}
          >
            <ChipFace name={file.name} size={sizeWords(file.size, t)} />
          </button>
        )}
      </span>
      {lost ? null : ways.menu}
    </>
  );
}

function PictureChip({ file }: { readonly file: EntryFile }) {
  const t = useT();
  const chip = useRef<HTMLButtonElement>(null);
  const read = useFileUrl(file, useSeen(chip));
  const [broken, setBroken] = useState(false);
  const [open, setOpen] = useState(false);
  const ways = useToPanel(
    file,
    chip,
    () => {
      setOpen(true);
    },
    useSave(file),
  );
  const lost = read.state === "lost";
  return (
    <>
      <span className={styles.slot}>
        {lost ? (
          <Lost file={file} />
        ) : (
          <button
            ref={chip}
            type="button"
            className={styles.chip}
            data-part="file"
            data-image=""
            data-file={file.id}
            aria-label={t("attached.show", { name: file.name, size: sizeWords(file.size, t) })}
            {...ways.props}
          >
            <ChipFace
              name={file.name}
              size={sizeWords(file.size, t)}
              thumb={read.state === "read" && !broken ? read.url : undefined}
              onBroken={() => {
                setBroken(true);
              }}
            />
          </button>
        )}
      </span>
      {lost ? null : ways.menu}
      {open && !lost ? (
        <PictureView
          file={file}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

/** A picture's small preview, with the zoom-in pointer; a click or Enter shows it large. */
function Preview({ file }: { readonly file: EntryFile }) {
  const t = useT();
  const frame = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const read = useFileUrl(file, useSeen(frame));
  const [broken, setBroken] = useState(false);
  const [open, setOpen] = useState(false);
  const ways = useToPanel(
    file,
    button,
    () => {
      setOpen(true);
    },
    useSave(file),
  );
  // Lost, it keeps its frame, so nothing under it moves: the frame says so, the name stands under it.
  if (read.state === "lost") {
    return (
      <figure ref={frame} className={styles.picture} data-part="file" data-image="" data-lost="">
        <span className={styles.frame}>{t("attached.lost")}</span>
        <figcaption className={styles.caption} dir="auto">
          {file.name}
        </figcaption>
      </figure>
    );
  }
  return (
    <figure ref={frame} className={styles.picture} data-part="file" data-image="">
      <button
        ref={button}
        type="button"
        className={styles.frame}
        data-file={file.id}
        aria-label={t("attached.show", { name: file.name, size: sizeWords(file.size, t) })}
        {...ways.props}
      >
        {read.state === "read" && !broken ? (
          <img
            src={read.url}
            alt=""
            draggable={false}
            onError={() => {
              setBroken(true);
            }}
          />
        ) : (
          <FileIcon />
        )}
      </button>
      <figcaption className={styles.caption} dir="auto">
        {broken
          ? t("attached.namedBroken", { name: file.name })
          : t("attached.named", { name: file.name, size: sizeWords(file.size, t) })}
      </figcaption>
      {ways.menu}
      {open ? (
        <PictureView
          file={file}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </figure>
  );
}

/** Where a picture a text places stands, in the size of its box: from its size when it is known. */
function Place({
  size,
  children,
}: {
  readonly size: { readonly width?: number | undefined; readonly height?: number | undefined };
  readonly children: ReactNode;
}) {
  const box =
    size.width === undefined || size.height === undefined
      ? undefined
      : ({ "--w": size.width, "--h": size.height } as CSSProperties);
  return (
    <span className={styles.place} style={box}>
      {children}
    </span>
  );
}

/**
 * A picture a text places, where it stands: as large as the column takes up to a calm height, with
 * the zoom-in pointer; a click or Enter shows it large. `label` is its words in the text, its alt.
 */
export function PlacedPicture({
  file,
  label,
}: {
  readonly file: EntryFile;
  readonly label: string;
}) {
  const t = useT();
  const button = useRef<HTMLButtonElement>(null);
  const read = useFileUrl(file, useSeen(button));
  const [broken, setBroken] = useState(false);
  const [open, setOpen] = useState(false);
  const ways = useToPanel(
    file,
    button,
    () => {
      setOpen(true);
    },
    useSave(file),
  );
  const lost = read.state === "lost";
  const drawn = read.state === "read" && !broken;
  return (
    <>
      <Place size={file}>
        {lost ? (
          <span className={styles.placed} data-part="placed" data-lost="">
            <span className={styles.caption} dir="auto">
              {t("attached.named", { name: file.name, size: t("attached.lost") })}
            </span>
          </span>
        ) : (
          <button
            ref={button}
            type="button"
            className={styles.placed}
            data-part="placed"
            data-file={file.id}
            data-drawn={drawn ? "" : undefined}
            aria-label={t("attached.show", { name: file.name, size: sizeWords(file.size, t) })}
            {...ways.props}
          >
            {drawn ? (
              <img
                src={read.url}
                alt={label === "" ? file.name : label}
                draggable={false}
                onError={() => {
                  setBroken(true);
                }}
              />
            ) : (
              <span className={styles.caption} dir="auto">
                {broken
                  ? t("attached.namedBroken", { name: file.name })
                  : t("attached.named", { name: file.name, size: sizeWords(file.size, t) })}
              </span>
            )}
          </button>
        )}
      </Place>
      {lost ? null : ways.menu}
      {open && !lost ? (
        <PictureView
          file={file}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

/** A picture of a text being written, by its slot: its name, and what this tab can draw of it. */
export interface DraftPicture {
  readonly name: string;
  /** Its bytes or its small copy, while this tab has either. */
  readonly url?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

/** The pictures a text being written places by slot (`attachment:N`), for its Preview. */
export const DraftPictures = createContext<ReadonlyMap<number, DraftPicture>>(new Map());

/** A picture not yet saved, in the Preview: in the box it will have, and opening nothing. */
export function DraftPlaced({ picture }: { readonly picture: DraftPicture }) {
  return (
    <Place size={picture}>
      <span className={styles.placed} data-part="placed" data-draft="">
        {picture.url === undefined ? (
          <span className={styles.caption} dir="auto">
            {picture.name}
          </span>
        ) : (
          <img src={picture.url} alt={picture.name} draggable={false} />
        )}
      </span>
    </Place>
  );
}

/** A picture large over the page, with Save. Escape or a click outside closes it. */
function PictureView({
  file,
  onClose,
}: {
  readonly file: EntryFile;
  readonly onClose: () => void;
}) {
  const t = useT();
  const save = useSave(file);
  const [round, setRound] = useState(0);
  const read = useFileUrl(file, true, round);
  const [broken, setBroken] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  // Escape is this view's wherever the focus is, before the window under it hears the key.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  return (
    <ModalOverlay
      ref={dimMotion}
      className={styles.overlay}
      isOpen
      isDismissable
      isKeyboardDismissDisabled
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal className={styles.modal}>
        <Dialog className={styles.dialog} aria-label={file.name} data-part="picture-view">
          <div className={styles.bar}>
            <Heading slot="title" level={2} className={styles.title} dir="auto">
              {file.name}
            </Heading>
            <span className={styles.size}>{sizeWords(file.size, t)}</span>
            <Button className={styles.act} isDisabled={read.state !== "read"} onPress={save}>
              <SaveIcon />
              {t("attached.saveButton")}
            </Button>
            <Button className={styles.act} aria-label={t("attached.close")} onPress={onClose}>
              <CrossIcon />
            </Button>
          </div>
          {read.state === "read" && !broken ? (
            <img
              className={styles.big}
              src={read.url}
              alt={file.name}
              onError={() => {
                setBroken(true);
              }}
            />
          ) : read.state === "reading" || read.state === "waiting" ? null : (
            <p className={styles.said} role="status">
              {broken
                ? t("attached.brokenLong")
                : read.state === "lost"
                  ? t("attached.lostLong")
                  : t("attached.unread")}
              {read.state === "failed" ? (
                <Button
                  className={styles.act}
                  onPress={() => {
                    setRound((n) => n + 1);
                  }}
                >
                  {t("attached.again")}
                </Button>
              ) : null}
            </p>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

/**
 * What stands under an entry: a preview of each picture and a chip of each other file that `text`
 * does not show already, so that nothing shows twice. `text` is given only where it is drawn with
 * its files: as Markdown, which places them, or with `chips`.
 */
export function FileStrip({
  files,
  text,
  chips = false,
}: {
  readonly files: readonly EntryFile[] | undefined;
  readonly text?: string | null | undefined;
  /** The text is plain and names each file by its chip, a picture too: each picture shows here. */
  readonly chips?: boolean;
}) {
  if (files === undefined || files.length === 0) return null;
  const named = new Set(fileReferences(text ?? "").map((reference) => reference.target));
  // A picture the text places stands there: under the words only what it does not place.
  const pictures = files.filter((file) => isPicture(file) && (chips || !named.has(file.id)));
  const others = files.filter((file) => !isPicture(file) && !named.has(file.id));
  if (pictures.length === 0 && others.length === 0) return null;
  return (
    <div className={styles.strip} data-part="files">
      {pictures.length === 0 ? null : (
        <div className={styles.pictures}>
          {pictures.map((file) => (
            <Preview key={file.id} file={file} />
          ))}
        </div>
      )}
      {others.length === 0 ? null : (
        <div className={styles.chips}>
          {others.map((file) => (
            <FileChip key={file.id} file={file} />
          ))}
        </div>
      )}
    </div>
  );
}

/** A plain text with a chip where it names one of `files`; the rest is the text as it is. */
export function withFiles(text: string, files: readonly EntryFile[] | undefined): ReactNode[] {
  if (files === undefined || files.length === 0) return [text];
  const out: ReactNode[] = [];
  let at = 0;
  for (const reference of fileReferences(text)) {
    const file = files.find((f) => f.id === reference.target);
    if (file === undefined) continue;
    out.push(text.slice(at, reference.at), <FileChip key={reference.at} file={file} />);
    at = reference.end;
  }
  out.push(text.slice(at));
  return out;
}
