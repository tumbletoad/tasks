// A file attached to a task, read beside the work: Markdown through the page's own renderer, text as
// it is, a picture fitted to the panel's width. Its bytes are the space's (`api.readFile`); nothing
// in them runs or loads, since Markdown is never HTML and text is only text. What draws at once is
// shown: a long file shows its start, and says so, with Save for all of it.
import { useContext, useEffect, useState } from "react";
import { classes } from "../app/css.ts";
import { SaveIcon } from "../app/Icons.tsx";
import { Session } from "../context.ts";
import { sizeWords } from "../files/Files.tsx";
import { isLost, readFile, saveBlob, viewOf, type FileView } from "../files/files.ts";
import { useT } from "../i18n/intl.tsx";
import libraryCss from "../library/Library.module.css";
import { Markdown } from "../task/markdown.tsx";
import chipCss from "../task/Chips.module.css";
import { PathEnd } from "../task/WindowPath.tsx";
import { FrameHead, frameClass } from "../window/Window.tsx";
import { PanelFocus, type BodyProps } from "./context.ts";
import css from "./Panel.module.css";

const styles = classes(css, [
  "frame",
  "scroll",
  "file",
  "plain",
  "picture",
  "cut",
  "gone",
  "again",
]);
const chip = classes(chipCss, ["openSplit", "open", "label"]);
const page = classes(libraryCss, ["md"]);

/** The most of a file that is shown: what draws at once. Markdown is laid out as a page's words. */
const SHOWN: { readonly [V in Exclude<FileView, "picture">]: number } = {
  text: 1_000_000,
  markdown: 200_000,
};

/** The words for each kind of file, over its tab. */
const KIND_WORDS = {
  markdown: "file.markdown",
  text: "file.text",
  picture: "file.picture",
} as const;

/** The type a picture's bytes are shown as, by its name's ending. */
const pictureType = (name: string): string => {
  const end = /\.([^.]+)$/u.exec(name)?.[1]?.toLowerCase() ?? "";
  return `image/${end === "jpg" ? "jpeg" : end}`;
};

type Read =
  | { readonly state: "reading" }
  | { readonly state: "picture"; readonly url: string; readonly size: number }
  | { readonly state: "text"; readonly text: string; readonly size: number; readonly cut: boolean }
  | { readonly state: "lost" }
  | { readonly state: "failed" };

/** A file's tab: its kind and size over it, with Save; the file itself in its own scroll. */
export function PanelFile({ tab }: BodyProps) {
  const t = useT();
  const { api, live } = useContext(Session);
  const view = viewOf(tab.title) ?? "text";
  const [round, setRound] = useState(0);
  const [read, setRead] = useState<Read>({ state: "reading" });
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let gone = false;
    let url: string | undefined;
    setRead({ state: "reading" });
    const reading = readFile(api, tab.ref, view === "picture" ? pictureType(tab.title) : "");
    reading.blob
      .then(async (blob) => {
        if (view === "picture") {
          if (gone) return;
          url = URL.createObjectURL(blob);
          setRead({ state: "picture", url, size: blob.size });
          return;
        }
        const most = SHOWN[view];
        const text = await blob.slice(0, most).text();
        if (!gone) setRead({ state: "text", text, size: blob.size, cut: blob.size > most });
      })
      .catch((error: unknown) => {
        if (gone || live.failed(error)) return;
        setRead({ state: isLost(error) ? "lost" : "failed" });
      });
    return () => {
      gone = true;
      reading.leave();
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [api, live, tab.ref, tab.title, view, round]);
  const save = () => {
    readFile(api, tab.ref, "").blob.then(
      (blob) => {
        saveBlob(blob, tab.title);
      },
      (error: unknown) => {
        if (!live.failed(error)) setRead({ state: isLost(error) ? "lost" : "failed" });
      },
    );
  };
  const size = read.state === "picture" || read.state === "text" ? read.size : undefined;
  return (
    <div className={`${frameClass} ${styles.frame}`} data-part="panel-file" data-ref={tab.ref}>
      <FrameHead
        path={
          <PathEnd>
            {size === undefined
              ? t(KIND_WORDS[view])
              : t("file.about", { kind: t(KIND_WORDS[view]), size: sizeWords(size, t) })}
          </PathEnd>
        }
        menu={
          read.state === "lost" ? undefined : (
            <span className={chip.openSplit}>
              <button
                type="button"
                className={chip.open}
                data-part="file-save"
                aria-label={t("attached.saveButton")}
                data-tip={t("attached.saveButton")}
                onClick={save}
              >
                <SaveIcon />
                <span className={chip.label} aria-hidden="true">
                  <span>{t("attached.saveButton")}</span>
                </span>
              </button>
            </span>
          )
        }
      />
      <div
        ref={useContext(PanelFocus)}
        className={styles.scroll}
        data-scroller=""
        data-panel-focus=""
        tabIndex={-1}
        aria-label={tab.title}
      >
        {read.state === "reading" ? null : read.state === "lost" ? (
          <p className={styles.gone} data-part="panel-gone">
            {t("panel.gone", { name: tab.title })}
          </p>
        ) : read.state === "failed" ? (
          <p className={styles.gone} role="status" data-part="file-unread">
            {t("file.unread", { name: tab.title })}
            <button
              type="button"
              className={`${chip.open} ${styles.again}`}
              onClick={() => {
                setRound((n) => n + 1);
              }}
            >
              {t("attached.again")}
            </button>
          </p>
        ) : read.state === "picture" ? (
          broken ? (
            <p className={styles.gone}>{t("attached.brokenLong")}</p>
          ) : (
            <div className={styles.file}>
              <img
                className={styles.picture}
                src={read.url}
                alt={tab.title}
                draggable={false}
                onError={() => {
                  setBroken(true);
                }}
              />
            </div>
          )
        ) : (
          <div className={styles.file} data-view={view}>
            {view === "markdown" ? (
              <Markdown text={read.text} className={page.md} headings />
            ) : (
              <pre className={styles.plain} dir="auto">
                {read.text}
              </pre>
            )}
            {read.cut ? (
              <p className={styles.cut} data-part="file-cut">
                {t("file.cut", {
                  shown: sizeWords(SHOWN[view === "markdown" ? "markdown" : "text"], t),
                  size: sizeWords(read.size, t),
                })}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
