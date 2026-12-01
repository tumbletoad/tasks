// The routines in the Trash, under its tasks: each with its round box, its schedule, where it was
// and who moved it there, and its own Restore, which brings it back paused so it never runs by
// surprise. They come with the Trash's first page (`task.trash`), read again whenever the feed
// moves a routine or a snapshot replaces what the page knew; one the live store holds is back.
import { placeTitles } from "../task/place.ts";
import { pathText } from "../task/PlacePath.tsx";
import { useContext, useEffect, useState } from "react";
import type { OutputOf } from "@ttasks/contracts";
import { formatWhen } from "@ttasks/client/today";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT } from "../i18n/intl.tsx";
import { actorName, IN_TEXT } from "../actor.ts";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { LoopIcon } from "./Routine.tsx";
import libraryCss from "../library/Library.module.css";
import css from "./Routine.module.css";

const styles = classes(libraryCss, ["trashed", "heading", "trashRow", "title", "line", "act"]);
const own = classes(css, ["box", "still", "trashedBox"]);

type TrashedRoutine = NonNullable<OutputOf<"task.trash">["routines"]>[number];

export function TrashedRoutines({
  q,
  onRows,
}: {
  readonly q: string;
  /** Once the first read has its answer, failed or not: whether any routine is listed. */
  readonly onRows?: (any: boolean) => void;
}) {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const edits = useEdits();
  const { instances, routines, nodes } = useLive();
  const clock = useClock(true);
  const [rows, setRows] = useState<readonly TrashedRoutine[]>([]);
  const [answered, setAnswered] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        if (reset || changes.some((change) => change.type === "routine")) setRound((n) => n + 1);
      }),
    [live],
  );
  useEffect(() => {
    let current = true;
    // The routines come with a first page; its one task row is the task list's to show.
    api.client.task.trash({ ...(q === "" ? {} : { q }), limit: 1 }).then(
      (answer) => {
        if (!current) return;
        setRows(answer.routines ?? []);
        setAnswered(true);
      },
      (error: unknown) => {
        // The Trash's tasks say when the service cannot be read: the routines add nothing to it.
        if (!current) return;
        live.failed(error);
        setAnswered(true);
      },
    );
    return () => {
      current = false;
    };
  }, [api, live, q, round]);
  const shown = rows.filter((row) => !routines.has(row.id));
  const any = shown.length > 0;
  useEffect(() => {
    if (answered) onRows?.(any);
  }, [answered, any, onRows]);
  if (!any) return null;
  const restore = (row: TrashedRoutine) => {
    void edits
      .write(
        (request, base) =>
          api.client.task.delete({
            tasks: [row.ref],
            restore: true,
            request_id: request,
            ...(base === undefined ? {} : { base }),
          }),
        () => ({ id: "routine.saidRestore", values: { title: row.title } }),
        { undo: true },
      )
      .catch((failed: unknown) => {
        if (!live.failed(failed)) say(refusalText(failed, t("routine.notSaved")));
      });
  };
  return (
    <section
      className={styles.trashed}
      aria-labelledby="trashed-routines"
      data-part="trashed-routines"
    >
      <h2 id="trashed-routines" className={styles.heading}>
        {t("trash.routines")}
      </h2>
      <ul>
        {shown.map((row) => {
          const where = pathText(placeTitles(nodes, row.under), 0, t);
          const values = {
            schedule: row.repeat,
            on: where === "" ? t("nav.routines") : where,
            who: actorName(row.removed.by, instances, t, IN_TEXT),
            when: formatWhen(Date.parse(row.removed.at), clock),
          };
          return (
            <li
              key={row.id}
              className={styles.trashRow}
              data-part="trashed-routine"
              data-ref={row.ref}
            >
              <span className={`${own.box} ${own.still} ${own.trashedBox}`} aria-hidden="true">
                <LoopIcon />
              </span>
              <span className={styles.title} dir="auto">
                {row.title}
              </span>
              <span className={styles.line} dir="auto">
                {row.removed.reason === undefined
                  ? t("trash.routineMoved", values)
                  : t("trash.routineMovedWhy", { ...values, why: row.removed.reason })}
              </span>
              <button
                type="button"
                className={styles.act}
                data-part="restore-routine"
                aria-label={t("trash.restoreLabel", { ref: row.ref })}
                onClick={() => {
                  restore(row);
                }}
              >
                {t("trash.restore")}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
