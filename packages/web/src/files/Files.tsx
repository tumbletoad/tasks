// An entry's files where it shows: under its words, each picture as a small preview that opens it
// large over the page, and any other file as a chip that saves it. A chip also stands where the
// entry's text names a file (markdown.tsx). A file the space lost shows by name as not available
// and opens nothing.
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { CrossIcon, FileIcon, SaveIcon } from "../app/Icons.tsx";
import { Session } from "../context.ts";
import { useT, type Translate } from "../i18n/intl.tsx";
import { dimMotion } from "../theme/motion.ts";
import css from "./Files.module.css";
import { fileBlob, isLost, isPicture, referenced, saveBlob, type EntryFile } from "./files.ts";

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
]);

/** A file's size in the page's words: "189 KB". */
function sizeWords(bytes: number, t: Translate): string {
  if (bytes < 1000) return t("attached.bytes", { n: bytes });
  if (bytes < 1_000_000) return t("attached.kb", { n: Math.round(bytes / 1000) });
  return t("attached.mb", { n: Math.round(bytes / 100_000) / 10 });
}

type Read =
  | { readonly state: "reading" }
  | { readonly state: "read"; readonly url: string }
  | { readonly state: "lost" }
  | { readonly state: "failed" };

/** The file's bytes at a `blob:` address of its own, let go when the caller goes. */
function useFileUrl({ id, type }: EntryFile, round = 0): Read {
  const { api } = useContext(Session);
  const [read, setRead] = useState<Read>({ state: "reading" });
  useEffect(() => {
    let url: string | undefined;
    let gone = false;
    setRead({ state: "reading" });
    fileBlob(api, id, type).then(
      (blob) => {
        if (gone) return;
        url = URL.createObjectURL(blob);
        setRead({ state: "read", url });
      },
      (error: unknown) => {
        if (!gone) setRead({ state: isLost(error) ? "lost" : "failed" });
      },
    );
    return () => {
      gone = true;
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [api, id, type, round]);
  return read;
}

/** Saves the file under its name, or says why it could not; `lost` hears a file the space lost. */
function useSave(file: EntryFile, lost?: () => void): () => void {
  const t = useT();
  const say = useToast();
  const { api } = useContext(Session);
  return () => {
    fileBlob(api, file.id, file.type).then(
      (blob) => {
        saveBlob(blob, file.name);
      },
      (error: unknown) => {
        if (lost !== undefined && isLost(error)) lost();
        else say(t("attached.failed", { name: file.name }));
      },
    );
  };
}

/** A file the space lost: its name, said as not available, and nothing to press. */
function Lost({ file }: { readonly file: EntryFile }) {
  const t = useT();
  return (
    <span className={`${styles.chip} ${styles.lost}`} data-part="file" data-lost="">
      <FileIcon />
      <span dir="auto">{file.name}</span>
      <span className={styles.size}>{t("attached.lost")}</span>
    </span>
  );
}

/**
 * A file as a chip: its icon, name and size. A picture shows a small copy of itself and opens
 * large; any other file is saved under its name, as the browser saves a download.
 */
export function FileChip({ file }: { readonly file: EntryFile }) {
  return isPicture(file) ? <PictureChip file={file} /> : <SaveChip file={file} />;
}

function SaveChip({ file }: { readonly file: EntryFile }) {
  const t = useT();
  const [lost, setLost] = useState(false);
  const save = useSave(file, () => {
    setLost(true);
  });
  if (lost) return <Lost file={file} />;
  return (
    <button
      type="button"
      className={styles.chip}
      data-part="file"
      aria-label={t("attached.save", { name: file.name, size: sizeWords(file.size, t) })}
      onClick={save}
    >
      <FileIcon />
      <span dir="auto">{file.name}</span>
      <span className={styles.size}>{sizeWords(file.size, t)}</span>
    </button>
  );
}

function PictureChip({ file }: { readonly file: EntryFile }) {
  const t = useT();
  const read = useFileUrl(file);
  const [open, setOpen] = useState(false);
  if (read.state === "lost") return <Lost file={file} />;
  return (
    <>
      <button
        type="button"
        className={styles.chip}
        data-part="file"
        data-image=""
        aria-label={t("attached.show", { name: file.name, size: sizeWords(file.size, t) })}
        onClick={() => {
          setOpen(true);
        }}
      >
        {read.state === "read" ? (
          <img className={styles.thumb} src={read.url} alt="" draggable={false} />
        ) : (
          <FileIcon />
        )}
        <span dir="auto">{file.name}</span>
        <span className={styles.size}>{sizeWords(file.size, t)}</span>
      </button>
      {open ? (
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
  const read = useFileUrl(file);
  const [open, setOpen] = useState(false);
  if (read.state === "lost") return <Lost file={file} />;
  return (
    <figure className={styles.picture} data-part="file" data-image="">
      <button
        type="button"
        className={styles.frame}
        aria-label={t("attached.show", { name: file.name, size: sizeWords(file.size, t) })}
        onClick={() => {
          setOpen(true);
        }}
      >
        {read.state === "read" ? <img src={read.url} alt="" draggable={false} /> : <FileIcon />}
      </button>
      <figcaption className={styles.caption} dir="auto">
        {t("attached.named", { name: file.name, size: sizeWords(file.size, t) })}
      </figcaption>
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
  const read = useFileUrl(file, round);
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
          {read.state === "read" ? (
            <img className={styles.big} src={read.url} alt={file.name} />
          ) : read.state === "reading" ? null : (
            <p className={styles.said} role="status">
              {read.state === "lost" ? t("attached.lostLong") : t("attached.unread")}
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

/** The files an entry carries, under its words: the pictures first, then the other files. */
export function FileStrip({ files }: { readonly files: readonly EntryFile[] | undefined }) {
  if (files === undefined || files.length === 0) return null;
  const pictures = files.filter(isPicture);
  const others = files.filter((file) => !isPicture(file));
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

/** A file's link in a text: `[name](attachment:at_…)`, with a `!` before it for a picture. */
const LINK = /!?\[[^\]\n]{1,500}\]\((attachment:at_[0-9a-z]{26})\)/gu;

/** A plain text with a chip where it names one of `files`; the rest is the text as it is. */
export function withFiles(text: string, files: readonly EntryFile[] | undefined): ReactNode[] {
  if (files === undefined || files.length === 0) return [text];
  const out: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(LINK)) {
    const file = files.find((f) => f.id === referenced(match[1] ?? ""));
    if (file === undefined) continue;
    out.push(text.slice(at, match.index), <FileChip key={match.index} file={file} />);
    at = match.index + match[0].length;
  }
  out.push(text.slice(at));
  return out;
}
