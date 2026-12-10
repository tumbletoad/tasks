// `/`, what a new tab opens: the machine's default space, at its landing view, or at the task
// `ttasks open <task>` named. A machine without a default opens its one space. Else the page between
// spaces (Between.tsx) leads with what keeps the tab from a space: the space this tab just closed,
// the default closed or not open, a link to a space this computer does not have, or the choice of a
// space; nothing is chosen for the person. So does a machine with no space open whose default is
// closed: the person is not new. Any other machine with no space open is the first opening
// (FirstOpening), led by a space of the person's that did not open, when there is one.
import { Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PRODUCT_NAME } from "@ttasks/brand";
import { LANDING } from "@ttasks/client/today";
import { useT } from "../i18n/intl.tsx";
import { landingLead } from "./between.ts";
import { Between, useSpaceList } from "./Between.tsx";
import { ClosedSaid, closedNow } from "./closed.tsx";
import { classes } from "./css.ts";
import { FirstOpening } from "./FirstOpening.tsx";
import css from "./Landing.module.css";
import { NotOpenNotes } from "./NotOpen.tsx";
import { openedFor } from "./opened.ts";
import { isServed, landingSpace, notOpen } from "./spaces.ts";

const styles = classes(css, ["line"]);

export function Landing({
  task,
  unknown = false,
}: {
  readonly task?: string;
  /** The route named a space this machine does not have: say so, and choose nothing for them. */
  readonly unknown?: boolean;
}) {
  const t = useT();
  const { list, again } = useSpaceList();
  const [justClosed] = useState(closedNow);
  const navigate = useNavigate();

  useEffect(() => {
    document.title = PRODUCT_NAME;
  }, []);

  if (list === undefined) return <p className={styles.line}>{t("app.starting")}</p>;
  if (list === "failed") return <p className={styles.line}>{t("space.listFailed")}</p>;
  const space = unknown ? undefined : landingSpace(list);
  if (space !== undefined) {
    return task === undefined ? (
      <Navigate to="/s/$space/$view" params={{ space, view: LANDING }} replace />
    ) : (
      <Navigate to="/s/$space/task/$task" params={{ space, task }} replace />
    );
  }
  // Where a space opened from here goes: a task link keeps its task.
  const opened = (answer: { readonly id: string; readonly copy?: string }) => {
    openedFor(answer.id, answer.copy);
    void (task === undefined
      ? navigate({ to: "/s/$space/$view", params: { space: answer.id, view: LANDING } })
      : navigate({ to: "/s/$space/task/$task", params: { space: answer.id, task } }));
  };
  const said = justClosed === undefined ? null : <ClosedSaid />;
  // The default closed, and nothing open: it leads, as where other spaces are open.
  const closedDefault =
    unknown || justClosed !== undefined
      ? undefined
      : list.closed.find((s) => s.id === list.default);
  if (list.spaces.some(isServed) || closedDefault !== undefined) {
    return (
      <>
        {said}
        <Between
          list={list}
          lead={unknown ? { kind: "unknown" } : landingLead(list, justClosed)}
          {...(task === undefined ? {} : { task })}
          onOpened={opened}
          onChanged={again}
        />
      </>
    );
  }
  // A space of the person's that did not open leads, unless this tab just closed one.
  const closed = notOpen(list);
  const [first, ...rest] = closed;
  const leads = justClosed === undefined ? first : undefined;
  const others = leads === undefined ? closed : rest;
  const note = unknown ? (
    <p className={styles.line} role="alert" data-part="unknown-space">
      {t("app.unknownSpace")}
    </p>
  ) : null;
  return (
    <>
      {said}
      <FirstOpening
        {...(justClosed === undefined ? {} : { closed: justClosed })}
        {...(leads === undefined
          ? {}
          : { waiting: { space: leads, onOpened: opened, onChanged: again } })}
        notes={
          note === null && others.length === 0 ? null : (
            <>
              {note}
              <NotOpenNotes
                spaces={others}
                className={styles.line}
                onOpened={opened}
                onChanged={again}
              />
            </>
          )
        }
      />
    </>
  );
}
