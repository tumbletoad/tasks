// The versions of a text, wherever it is read: a Library page's body, and the description of a
// task, a routine, a project or the space. The list opens a part at a time, newest first, each
// version with who changed it, when and why, and Show and Restore. Show puts the version's words in
// place of the text, read-only, under a line with Restore and the way back to the current words.
// Restore writes the version back as a new edit over the words the screen read: when someone changed
// them since, nothing is written, the words are read again and Restore is there on the newest.
// Where the words are only read (a read-only space, a task in the Trash or finished), a version is
// shown and not restored.
import { useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { formatWhen } from "@ttasks/client/today";
import { actorName, IN_TEXT } from "../actor.ts";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT } from "../i18n/intl.tsx";
import { useClock } from "../row/useClock.ts";
import { VersionsIcon } from "../row/icons.tsx";
import { useLive } from "../store/hooks.ts";
import type { Version } from "./calls.ts";
import css from "./Library.module.css";

const styles = classes(css, [
  "versions",
  "version",
  "when",
  "who",
  "why",
  "acts",
  "current",
  "act",
  "more",
  "quiet",
  "shown",
  "versionsPen",
]);

const codeOf = (error: unknown): unknown =>
  typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;

export interface VersionsOf {
  /** page.history's target: a page's or a task's reference, a project's ID, or "space". */
  readonly target: string;
  /** Changes whenever the words may have changed: what is read is read again. */
  readonly round: unknown;
  /** What a Restore refused over newer words names: a page's reference, a task's title. */
  readonly name: string;
  /** Writes the version's words back as a new edit; none where the words are only read. */
  readonly restore:
    ((version: Version, text: string, when: string) => Promise<unknown>) | undefined;
  /** After a Restore with the words it brought back, or after one refused: read the words again. */
  readonly onRead?: (restored: string | undefined) => void;
  /** The version's words as the place draws its text. */
  readonly draw: (text: string) => ReactNode;
  /** Whether the text has an earlier version is read: the way to the list shows only then. */
  readonly probe?: boolean;
}

export interface Versions {
  /** The way to the list beside the words (VersionsPen), where the focus goes back. */
  readonly pen: RefObject<HTMLButtonElement | null>;
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  /** The list, while it is open. */
  readonly list: ReactNode;
  /** The version in place of the words, with its line; undefined while the words are current. */
  readonly shown: ReactNode;
  /** The text has a version before the current one (read only with `probe`). */
  readonly earlier: boolean;
}

export function useVersions({
  target,
  round,
  name,
  restore,
  onRead,
  draw,
  probe = false,
}: VersionsOf): Versions {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const { instances } = useLive();
  const clock = useClock(true);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<{ readonly version: Version; readonly text: string }>();
  const [earlier, setEarlier] = useState(false);
  const banner = useRef<HTMLParagraphElement>(null);
  const pen = useRef<HTMLButtonElement>(null);
  const showing = shown !== undefined;
  const wasShowing = useRef(false);
  useEffect(() => {
    // The version's line takes the focus; once it goes, its way back beside the words has it.
    if (showing) banner.current?.focus({ preventScroll: false });
    else if (wasShowing.current) pen.current?.focus({ preventScroll: true });
    wasShowing.current = showing;
  }, [showing, shown]);
  useEffect(() => {
    if (!probe) return;
    let current = true;
    api.client.page.history({ target, limit: 2 }).then(
      (answer) => {
        if (current && answer.view === "versions") setEarlier(answer.versions.length > 1);
      },
      (error: unknown) => {
        live.failed(error);
      },
    );
    return () => {
      current = false;
    };
  }, [api, live, target, round, probe]);
  const whenOf = (version: Version) => formatWhen(Date.parse(version.at), clock);
  const wordsOf = async (version: Version): Promise<string> => {
    if (shown?.version.seq === version.seq) return shown.text;
    const answer = await api.client.page.history({ target, seq: version.seq });
    if (answer.view !== "version") throw new Error("not a version");
    return answer.text;
  };
  const show = (version: Version) => {
    wordsOf(version).then(
      (text) => {
        setShown({ version, text });
      },
      (error: unknown) => {
        if (!live.failed(error)) say(t("versions.failed"));
      },
    );
  };
  const restoring =
    restore === undefined
      ? undefined
      : (version: Version) => {
          let words = "";
          wordsOf(version)
            .then((text) => {
              words = text;
              return restore(version, text, whenOf(version));
            })
            .then(
              () => {
                setShown(undefined);
                onRead?.(words);
              },
              (error: unknown) => {
                if (live.failed(error)) return;
                // Someone changed the words since: back to the current ones, read anew, so the
                // person sees them before a Restore over them can be pressed again.
                const conflict = codeOf(error) === "conflict";
                say(
                  conflict
                    ? t("versions.conflict", { name })
                    : refusalText(error, t("versions.restoreFailed")),
                );
                if (conflict) setShown(undefined);
                onRead?.(undefined);
              },
            );
        };
  return {
    pen,
    open,
    setOpen,
    earlier,
    list: open ? (
      <List
        target={target}
        round={round}
        shown={shown?.version.seq}
        onShow={show}
        onRestore={restoring}
      />
    ) : null,
    shown:
      shown === undefined ? undefined : (
        <>
          <p ref={banner} tabIndex={-1} className={styles.shown}>
            {t("versions.versionOf", {
              when: whenOf(shown.version),
              who: actorName(shown.version.by, instances, t, IN_TEXT),
            })}
            {restoring === undefined ? null : (
              <button
                type="button"
                className={styles.act}
                data-part="restore-shown"
                onClick={() => {
                  restoring(shown.version);
                }}
              >
                {t("versions.restoreThis")}
              </button>
            )}
            <button
              type="button"
              className={styles.act}
              data-part="back-to-current"
              onClick={() => {
                setShown(undefined);
              }}
            >
              {t("versions.backToCurrent")}
            </button>
          </p>
          {draw(shown.text)}
        </>
      ),
  };
}

/**
 * The way to a description's versions, beside its pen: in sight while the pointer is on the text or
 * the focus in it, and always on a touch screen, which has no pointer to rest there.
 */
export function VersionsPen({ versions }: { readonly versions: Versions }) {
  const t = useT();
  if (!versions.earlier && !versions.open) return null;
  return (
    <button
      ref={versions.pen}
      type="button"
      className={styles.versionsPen}
      data-part="versions-toggle"
      aria-label={t("versions.title")}
      data-tip={t("versions.title")}
      aria-expanded={versions.open}
      onClick={(event) => {
        // The text around it asks an agent on a click: this only opens the list.
        event.stopPropagation();
        versions.setOpen(!versions.open);
      }}
    >
      <VersionsIcon />
    </button>
  );
}

/** The versions, newest first, a part at a time; each with Show and, where it may be, Restore. */
function List({
  target,
  round,
  shown,
  onShow,
  onRestore,
}: {
  readonly target: string;
  readonly round: unknown;
  readonly shown: number | undefined;
  readonly onShow: (version: Version) => void;
  readonly onRestore: ((version: Version) => void) | undefined;
}) {
  const t = useT();
  const { api, live } = useContext(Session);
  const clock = useClock(true);
  const { instances } = useLive();
  const [list, setList] = useState<{ versions: Version[]; cursor?: string | undefined }>();
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let current = true;
    api.client.page.history({ target }).then(
      (answer) => {
        if (!current || answer.view !== "versions") return;
        setFailed(false);
        setList({ versions: answer.versions, cursor: answer.cursor });
      },
      (error: unknown) => {
        if (current && !live.failed(error)) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [api, live, target, round, again]);
  const older = () => {
    const cursor = list?.cursor;
    if (cursor === undefined) return;
    api.client.page.history({ target, cursor }).then(
      (answer) => {
        if (answer.view !== "versions") return;
        setList((now) => ({
          versions: [...(now?.versions ?? []), ...answer.versions],
          cursor: answer.cursor,
        }));
      },
      (error: unknown) => {
        if (!live.failed(error)) setFailed(true);
      },
    );
  };
  if (failed) {
    return (
      <p className={styles.quiet} role="status">
        {t("versions.failed")}
        <button
          type="button"
          className={styles.act}
          onClick={() => {
            setAgain((n) => n + 1);
          }}
        >
          {t("edit.tryAgain")}
        </button>
      </p>
    );
  }
  if (list === undefined) return null;
  // Versions saved in the same minute are told apart by their seconds.
  const minutes = list.versions.map((v) => formatWhen(Date.parse(v.at), clock));
  const shared = new Set(minutes.filter((when, i) => minutes.indexOf(when) !== i));
  const whenOf = (version: Version) => {
    const at = Date.parse(version.at);
    const when = formatWhen(at, clock);
    return shared.has(when) ? formatWhen(at, clock, true) : when;
  };
  const whyOf = (version: Version): string => {
    if (version.why !== undefined) return version.why;
    if (version.restored_from === undefined) return "";
    const of = list.versions.find((v) => v.seq === version.restored_from);
    return of === undefined
      ? t("versions.restoredEarlier")
      : t("versions.restoredOf", { when: whenOf(of) });
  };
  return (
    <div className={styles.versions} data-part="versions">
      <ol aria-label={t("versions.title")}>
        {list.versions.map((version, i) => (
          <li
            key={version.seq}
            className={styles.version}
            data-part="version"
            data-shown={shown === version.seq || undefined}
          >
            <span className={styles.when}>{whenOf(version)}</span>
            <span className={styles.who}>{actorName(version.by, instances, t, IN_TEXT)}</span>
            <span className={styles.why} dir="auto">
              {whyOf(version)}
            </span>
            <span className={styles.acts}>
              {i === 0 ? (
                <span className={styles.current}>{t("versions.current")}</span>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.act}
                    data-part="version-show"
                    aria-label={t("versions.showLabel", { when: whenOf(version) })}
                    aria-pressed={shown === version.seq}
                    onClick={() => {
                      onShow(version);
                    }}
                  >
                    {t("versions.show")}
                  </button>
                  {onRestore === undefined ? null : (
                    <button
                      type="button"
                      className={styles.act}
                      data-part="version-restore"
                      aria-label={t("versions.restoreLabel", { when: whenOf(version) })}
                      onClick={() => {
                        onRestore(version);
                      }}
                    >
                      {t("versions.restore")}
                    </button>
                  )}
                </>
              )}
            </span>
          </li>
        ))}
      </ol>
      {list.cursor === undefined ? null : (
        <button type="button" className={styles.more} onClick={older}>
          {t("versions.older")}
        </button>
      )}
    </div>
  );
}
