// The files above the prompt bar's text: a small tile for each, with its cross, and a line for each
// file that is not uploaded, saying which and what to do: try it again, or attach it again.
import { useContext, useEffect, useRef } from "react";
import { classes } from "../app/css.ts";
import { CrossIcon, FileIcon } from "../app/Icons.tsx";
import { Session } from "../context.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { useT } from "../i18n/intl.tsx";
import { sayMsg } from "../row/say.ts";
import { isPictureType } from "./attach.ts";
import type { Bar, BarFile } from "./barFiles.ts";
import { sizeWords } from "./Files.tsx";
import keptCss from "../edit/Unsaved.module.css";
import css from "./BarFiles.module.css";

const styles = classes(css, ["files", "tiles", "tile", "kind", "cross"]);
const line = classes(keptCss, ["line", "act"]);

/** A file's kind as its tile names it: its extension, short. */
const kindOf = (name: string): string | undefined => {
  const dot = name.lastIndexOf(".");
  const kind = dot > 0 ? name.slice(dot + 1).toUpperCase() : "";
  return kind.length > 0 && kind.length <= 4 ? kind : undefined;
};

function Tile({
  file,
  onRemove,
}: {
  readonly file: BarFile;
  /** None on a bar that only shows. */
  readonly onRemove: (() => void) | undefined;
}) {
  const t = useT();
  const kind = kindOf(file.name);
  const label =
    file.state === "uploading"
      ? t("attached.uploading", { name: file.name })
      : t("attached.tile", { name: file.name, size: sizeWords(file.size, t) });
  return (
    <span
      className={styles.tile}
      data-part="bar-file"
      data-state={file.state}
      role="group"
      aria-label={label}
      aria-busy={file.state === "uploading"}
      data-tip={file.name}
    >
      {file.thumb !== undefined && isPictureType(file.type) ? (
        <img src={file.thumb} alt="" draggable={false} />
      ) : kind === undefined ? (
        <FileIcon />
      ) : (
        <span className={styles.kind}>{kind}</span>
      )}
      {onRemove === undefined ? null : (
        <button
          type="button"
          className={styles.cross}
          data-part="remove-file"
          aria-label={t("attached.remove", { name: file.name })}
          data-tip={t("attached.remove", { name: file.name })}
          onClick={onRemove}
        >
          <CrossIcon />
        </button>
      )}
    </span>
  );
}

/** What a failed upload says: a read-only space and a full disk by name, else that it failed. */
function failure(t: ReturnType<typeof useT>, name: string, error: unknown): string {
  const readOnly = readOnlyReason(error);
  if (readOnly !== undefined) {
    return t("attached.readOnly", { name, why: sayMsg(t, readOnlyWhy(readOnly)) });
  }
  const code = (error as { code?: unknown } | undefined)?.code;
  return t(code === "too_large" ? "attached.noRoom" : "attached.notUploaded", { name });
}

/** The files above a bar's text; without `bar`, only shown, as a task in the Trash keeps them. */
export function BarFiles({
  bar,
  files,
  onRemove,
}: {
  readonly bar?: Bar;
  /** The files the bar shows: those dropped or picked, and those whose chips stand. */
  readonly files: readonly BarFile[];
  readonly onRemove?: (file: BarFile) => void;
}) {
  const t = useT();
  const { live } = useContext(Session);
  const picker = useRef<HTMLInputElement>(null);
  const asked = useRef<number | undefined>(undefined);
  const told = useRef(new WeakSet<object>());
  // A sign-in that expired, or another build of the service: the page's own handler, once.
  useEffect(() => {
    for (const file of files) {
      if (file.state !== "failed" || typeof file.error !== "object" || file.error === null)
        continue;
      if (told.current.has(file.error)) continue;
      told.current.add(file.error);
      live.failed(file.error);
    }
  }, [files, live]);
  if (files.length === 0) return null;
  const waiting = files.filter((file) => file.state === "failed" || file.state === "missing");
  return (
    <div className={styles.files} data-part="bar-files">
      <div className={styles.tiles}>
        {files.map((file) => (
          <Tile
            key={file.slot}
            file={file}
            onRemove={
              onRemove === undefined
                ? undefined
                : () => {
                    onRemove(file);
                  }
            }
          />
        ))}
      </div>
      {bar === undefined || waiting.length === 0 ? null : (
        <div role="status">
          {waiting.map((file) => (
            <p key={file.slot} className={line.line} data-part="bar-file-waits">
              {file.state === "failed"
                ? failure(t, file.name, file.error)
                : t("attached.gone", { name: file.name })}
              <button
                type="button"
                className={line.act}
                onClick={() => {
                  if (file.state === "failed") {
                    bar.again(file.slot);
                    return;
                  }
                  asked.current = file.slot;
                  picker.current?.click();
                }}
              >
                {t(file.state === "failed" ? "attached.again" : "attached.attachAgain")}
              </button>
            </p>
          ))}
        </div>
      )}
      <input
        ref={picker}
        type="file"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const picked = event.currentTarget.files?.[0];
          if (picked !== undefined && asked.current !== undefined) {
            bar?.replace(asked.current, picked);
          }
          event.currentTarget.value = "";
        }}
      />
    </div>
  );
}
