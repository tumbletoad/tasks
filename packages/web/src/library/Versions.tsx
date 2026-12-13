// The versions of a text, wherever it is read: a Library page's body, and the description of a
// task, a routine, a project or the space. The list opens a part at a time, newest first, each
// version with who changed it, when and why, and Changes, Show and Restore. Changes puts what that
// version's change did in place of the text: the words it replaced and the words it wrote, marked,
// under a line that names both versions. Show puts the version's words in place of the text,
// read-only, under a line with Restore. Both lines have the way back to the current words, as Esc.
// Restore writes the version back as a new edit over the words the screen read: when someone changed
// them since, nothing is written, the words are read again and Restore is there on the newest.
// Where the words are only read (a read-only space, a task in the Trash or finished), a version is
// shown and not restored.
import {
  Fragment,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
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
  "shownWords",
  "versionsPen",
]);

const codeOf = (error: unknown): unknown =>
  typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;

/** A version's words, and the words its change replaced; none where the change made the text. */
interface Words {
  readonly text: string;
  readonly before?: string | undefined;
}

/** A change shown, with its time and the time of the version it changed, as the list says them. */
interface Changes {
  readonly when: string;
  /** None where the list has not read the version before. */
  readonly before?: string | undefined;
}

/** What stands in place of the words: a version, or with `changes` what its change did. */
interface Shown extends Words {
  readonly version: Version;
  readonly changes?: Changes | undefined;
}

const changesOf = (shown: Shown): boolean => shown.changes !== undefined;

/** Which version stands in place of the words, and whether as its Changes. */
interface Chosen {
  readonly seq: number;
  readonly changes: boolean;
}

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
  /** The version's words as the place draws its text; with `before`, as the change from them. */
  readonly draw: (text: string, before?: string) => ReactNode;
}

export interface Versions {
  /** The way to the list (VersionsPen, or a page's Versions), where the focus goes back. */
  readonly pen: RefObject<HTMLButtonElement | null>;
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  /** The list, while it is open. */
  readonly list: ReactNode;
  /** The version in place of the words, with its line; undefined while the words are current. */
  readonly shown: ReactNode;
}

export function useVersions({ target, round, name, restore, onRead, draw }: VersionsOf): Versions {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const { instances, space } = useLive();
  const clock = useClock(true);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<Shown>();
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
  const whenOf = (version: Version) => formatWhen(Date.parse(version.at), clock);
  const wordsOf = async (version: Version): Promise<Words> => {
    if (shown?.version.seq === version.seq) return shown;
    const answer = await api.client.page.history({ target, seq: version.seq });
    if (answer.view !== "version") throw new Error("not a version");
    return { text: answer.text, before: answer.before };
  };
  const show = (version: Version, changes?: Changes) => {
    wordsOf(version).then(
      (words) => {
        setShown({ version, text: words.text, before: words.before, changes });
      },
      (error: unknown) => {
        if (!live.failed(error)) say(t("versions.failed"));
      },
    );
  };
  // A read-only space restores nothing, whatever the place would write.
  const restoring =
    restore === undefined || space?.read_only !== undefined
      ? undefined
      : (version: Version) => {
          let words = "";
          wordsOf(version)
            .then(({ text }) => {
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
  const lineOf = (now: Shown): string => {
    const who = actorName(now.version.by, instances, t, IN_TEXT);
    if (now.changes === undefined) {
      return t("versions.versionOf", { when: whenOf(now.version), who });
    }
    const { when, before } = now.changes;
    return before === undefined
      ? t("versions.changesOf", { when, who })
      : t("versions.changesTo", { when, who, before });
  };
  return {
    pen,
    open,
    setOpen,
    list: open ? (
      <List
        target={target}
        round={round}
        shown={
          shown === undefined ? undefined : { seq: shown.version.seq, changes: changesOf(shown) }
        }
        onShow={show}
        onRestore={restoring}
      />
    ) : null,
    shown:
      shown === undefined ? undefined : (
        <div
          className={styles.shownWords}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // The way back, as its button: the words take its place, not the window's own Esc.
            event.stopPropagation();
            setShown(undefined);
          }}
        >
          <p ref={banner} tabIndex={-1} className={styles.shown} data-part="shown-line">
            {lineOf(shown)}
            {restoring === undefined || changesOf(shown) ? null : (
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
          {/* Keyed by the version: what a comparison has unfolded stays with its change. */}
          <Fragment key={shown.version.seq}>
            {draw(shown.text, changesOf(shown) ? (shown.before ?? "") : undefined)}
          </Fragment>
        </div>
      ),
  };
}

/**
 * Whether a text has a version, asked only while `ask` (it is empty): an emptied description keeps
 * the way to its earlier words in sight, and one never written shows none.
 */
export function useEarlier(target: string, round: unknown, ask: boolean): boolean {
  const { api } = useContext(Session);
  const [some, setSome] = useState(false);
  useEffect(() => {
    if (!ask) return;
    let current = true;
    api.client.page.history({ target, limit: 1 }).then(
      (answer) => {
        if (current && answer.view === "versions") setSome(answer.versions.length > 0);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, target, round, ask]);
  return ask && some;
}

/**
 * The way to a description's versions, beside its pen: in sight while the pointer is on the text or
 * the focus in it, and always on a touch screen, which has no pointer to rest there.
 */
export function VersionsPen({
  versions,
  always = false,
}: {
  readonly versions: Versions;
  /** In sight at rest too: there are no words to rest the pointer on. */
  readonly always?: boolean;
}) {
  const t = useT();
  return (
    <button
      ref={versions.pen}
      type="button"
      className={styles.versionsPen}
      data-part="versions-toggle"
      aria-label={t("versions.title")}
      data-tip={t("versions.title")}
      aria-expanded={versions.open}
      data-always={always || undefined}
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

/**
 * The versions, newest first, a part at a time; each with Changes where a version stands before it,
 * Show, and where it may be, Restore.
 */
function List({
  target,
  round,
  shown,
  onShow,
  onRestore,
}: {
  readonly target: string;
  readonly round: unknown;
  readonly shown: Chosen | undefined;
  readonly onShow: (version: Version, changes?: Changes) => void;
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
            data-shown={shown?.seq === version.seq || undefined}
          >
            <span className={styles.when}>{whenOf(version)}</span>
            <span className={styles.who}>{actorName(version.by, instances, t, IN_TEXT)}</span>
            <span className={styles.why} dir="auto">
              {whyOf(version)}
            </span>
            <span className={styles.acts}>
              {i < list.versions.length - 1 || list.cursor !== undefined ? (
                <button
                  type="button"
                  className={styles.act}
                  data-part="version-changes"
                  aria-label={t("versions.changesLabel", { when: whenOf(version) })}
                  aria-pressed={shown?.seq === version.seq && shown.changes}
                  onClick={() => {
                    const before = list.versions[i + 1];
                    onShow(version, {
                      when: whenOf(version),
                      before: before === undefined ? undefined : whenOf(before),
                    });
                  }}
                >
                  {t("versions.changes")}
                </button>
              ) : null}
              {i === 0 ? (
                <span className={styles.current}>{t("versions.current")}</span>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.act}
                    data-part="version-show"
                    aria-label={t("versions.showLabel", { when: whenOf(version) })}
                    aria-pressed={shown?.seq === version.seq && !shown.changes}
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
