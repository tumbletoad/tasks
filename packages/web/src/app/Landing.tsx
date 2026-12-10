// `/`, what a new tab opens: the machine's default space, at its landing view, or
// at the task `ttasks open <task>` named. A machine without a default opens its one space; when it
// has several, or its default is not open, the person chooses, and nothing is chosen for them. A
// machine with no space open is the first opening (FirstOpening), led by a space of the person's
// that did not open, when there is one. A tab that closed its own space
// says so where it lands, with Open again (closed.tsx).
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PRODUCT_NAME } from "@ttasks/brand";
import { SignedOut } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import css from "./Landing.module.css";
import { useAuth, useMachineApi } from "./session.tsx";
import { NotOpenNotes } from "./NotOpen.tsx";
import { FirstOpening } from "./FirstOpening.tsx";
import {
  isServed,
  landingSpace,
  listSpaces,
  notOpen,
  stillOpening,
  type SpaceList,
} from "./spaces.ts";
import { LANDING } from "@ttasks/client/today";
import { classes } from "./css.ts";
import { openedFor } from "./opened.ts";
import { ClosedNote, closedNow } from "./closed.tsx";
import type { WayOutAnswer } from "../api.ts";

const styles = classes(css, ["line", "page", "space", "spaces"]);

/** How long the list waits before it is read again while a space opens. */
const SETTLE_MS = 1000;

export function Landing({
  task,
  unknown = false,
}: {
  readonly task?: string;
  /** The route named a space this machine does not have: say so, and choose nothing for them. */
  readonly unknown?: boolean;
}) {
  const t = useT();
  const auth = useAuth();
  const api = useMachineApi();
  const [list, setList] = useState<SpaceList | "failed" | undefined>(undefined);
  // Read again when a space is in another state than its note says.
  const [reads, setReads] = useState(0);
  const [justClosed] = useState(closedNow);
  const navigate = useNavigate();

  useEffect(() => {
    let current = true;
    listSpaces(api).then(
      (found) => {
        if (current) setList(found);
      },
      (error: unknown) => {
        if (error instanceof SignedOut) auth.signedOut();
        else if (current) setList("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [api, auth, reads]);

  // A space still opening (the service has just started) settles by itself: read again until none is.
  useEffect(() => {
    if (list === undefined || list === "failed" || !stillOpening(list)) return;
    const timer = setTimeout(() => {
      setReads((n) => n + 1);
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [list]);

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
  const served = list.spaces.filter(isServed);
  const closed = notOpen(list);
  // Where the space links go: a task link keeps its task.
  const opened = (answer: WayOutAnswer) => {
    openedFor(answer.id, answer.copy);
    void (task === undefined
      ? navigate({ to: "/s/$space/$view", params: { space: answer.id, view: LANDING } })
      : navigate({ to: "/s/$space/task/$task", params: { space: answer.id, task } }));
  };
  const changed = () => {
    setReads((n) => n + 1);
  };
  const note = unknown ? (
    <p className={styles.line} role="alert" data-part="unknown-space">
      {t("app.unknownSpace")}
    </p>
  ) : null;
  if (served.length === 0) {
    // A space of the person's that did not open leads, unless this tab just closed one.
    const [first, ...rest] = closed;
    const leads = justClosed === undefined ? first : undefined;
    const others = leads === undefined ? closed : rest;
    return (
      <FirstOpening
        {...(justClosed === undefined ? {} : { closed: justClosed })}
        {...(leads === undefined
          ? {}
          : { waiting: { space: leads, onOpened: opened, onChanged: changed } })}
        notes={
          note === null && others.length === 0 ? null : (
            <>
              {note}
              <NotOpenNotes
                spaces={others}
                className={styles.line}
                onOpened={opened}
                onChanged={changed}
              />
            </>
          )
        }
      />
    );
  }
  return (
    <main className={styles.page}>
      {note}
      {justClosed === undefined ? null : <ClosedNote closed={justClosed} className={styles.line} />}
      <p className={styles.line}>{t("app.pickSpace")}</p>
      <ul className={styles.spaces}>
        {served.map((item) => (
          <li key={item.id}>
            {/* A task link keeps its task through the choice. */}
            {task === undefined ? (
              <Link
                to="/s/$space/$view"
                params={{ space: item.id, view: LANDING }}
                className={styles.space}
              >
                <span dir="auto">{item.name}</span>
              </Link>
            ) : (
              <Link
                to="/s/$space/task/$task"
                params={{ space: item.id, task }}
                className={styles.space}
              >
                <span dir="auto">{item.name}</span>
              </Link>
            )}
          </li>
        ))}
      </ul>
      <NotOpenNotes spaces={closed} className={styles.line} onOpened={opened} onChanged={changed} />
    </main>
  );
}
