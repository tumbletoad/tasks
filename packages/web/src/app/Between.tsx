// The page between spaces: where no space is in front of the person, in the first opening's manner
// but at the day's tempo. It says in one sentence what happened, when something did, with the one
// press that undoes it, and lists the spaces to go to, the person's own before those that come with
// the app. When new tabs have no default to open, Make default stands beside each space of the
// person's, so the question does not come back. New space and Open folder are under it, as in the
// space menu; nothing that needs an open space is. The focus starts on the first thing to press:
// the way out, else the first space.
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "react-aria-components";
import { PRODUCT_NAME } from "@ttasks/brand";
import { LANDING } from "@ttasks/client/today";
import { SignedOut } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import {
  goTo,
  hasServedDefault,
  leadSpace,
  unshownLead,
  type Lead,
  type Unshown,
} from "./between.ts";
import css from "./Between.module.css";
import { closedLine, closedValues, OpenAgain } from "./closed.tsx";
import { classes } from "./css.ts";
import { NotOpenLead } from "./FirstOpening.tsx";
import first from "./FirstOpening.module.css";
import { Gate } from "./Gate.tsx";
import { NotOpenNotes } from "./NotOpen.tsx";
import { openedFor } from "./opened.ts";
import { useAuth, useMachineApi } from "./session.tsx";
import type { SpaceFormMode } from "./SpaceForm.tsx";
import { AddSpace } from "./SpaceSwitcher.tsx";
import setup from "./Setup.module.css";
import wayOut from "./WayOut.module.css";
import {
  landingViewOf,
  listSpaces,
  makeDefault,
  notOpen,
  stillOpening,
  type SpaceItem,
  type SpaceList,
} from "./spaces.ts";

const styles = classes(css, [
  "adds",
  "gate",
  "go",
  "list",
  "make",
  "note",
  "row",
  "said",
  "spaces",
  "tag",
]);
const look = classes(first, ["lead", "mark", "notes", "stage", "step", "title", "words"]);
const buttons = classes(setup, ["error", "label", "primary", "quiet"]);
const ways = classes(wayOut, ["way"]);

/** How long the list waits before it is read again while a space opens. */
const SETTLE_MS = 1000;

/** The machine's spaces, read again when asked and, while a space opens, until none is. */
export function useSpaceList(): {
  readonly list: SpaceList | "failed" | undefined;
  readonly again: () => void;
} {
  const api = useMachineApi();
  const auth = useAuth();
  const [list, setList] = useState<SpaceList | "failed" | undefined>(undefined);
  const [reads, setReads] = useState(0);
  const again = useCallback(() => {
    setReads((n) => n + 1);
  }, []);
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
  useEffect(() => {
    if (list === undefined || list === "failed" || !stillOpening(list)) return;
    const timer = setTimeout(again, SETTLE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [list, again]);
  return { list, again };
}

/** A space opened from the page: its ID, and the copy the tab that loads it asks for. */
interface Opened {
  readonly id: string;
  readonly copy?: string;
}

const NO_SPACES: SpaceList = { spaces: [], unopened: [], closed: [], default: null };

/** A tab of a space that shows nothing of it: the page between spaces, led by why. */
export function UnshownSpace({ space, copy, gone }: Unshown) {
  const { list, again } = useSpaceList();
  const navigate = useNavigate();
  if (list === undefined) return null;
  return (
    <Between
      list={list === "failed" ? NO_SPACES : list}
      lead={unshownLead(list === "failed" ? "unread" : list, { space, copy, gone })}
      here={space}
      part="not-shown"
      onOpened={(opened) => {
        openedFor(opened.id, opened.copy);
        // Its own space opened again: the tab loads it where it was.
        if (opened.id === space) location.reload();
        else void navigate({ to: "/s/$space/$view", params: { space: opened.id, view: LANDING } });
      }}
      onChanged={again}
    />
  );
}

export function Between({
  list,
  lead,
  here,
  task,
  part,
  onOpened,
  onChanged,
}: {
  readonly list: SpaceList;
  readonly lead: Lead;
  /** The space of the tab, which is not offered to go to. */
  readonly here?: string;
  /** The task a link names: going to a space keeps it. */
  readonly task?: string;
  /** What the lead is marked as, in place of its kind. */
  readonly part?: string;
  /** A space opened from here: the page goes to it. */
  readonly onOpened: (opened: Opened) => void;
  /** A space is in another state than the page says: the list is read again. */
  readonly onChanged: () => void;
}) {
  const t = useT();
  const api = useMachineApi();
  const auth = useAuth();
  const titleId = useId();
  const labelId = useId();
  const step = useRef<HTMLDivElement>(null);
  // Make default changes it here at once; the list is not read again for it.
  const [chosen, setChosen] = useState(list.default);
  const [making, setMaking] = useState(false);
  const [said, setSaid] = useState<{ readonly text: string; readonly failed: boolean }>();
  const [adding, setAdding] = useState<SpaceFormMode | undefined>(undefined);
  const about = leadSpace(lead);
  const rows = goTo(list, [here, about]);
  const offerDefault = !hasServedDefault(list, chosen);
  const notes = notOpen(list).filter(
    (s) => s.id === undefined || (s.id !== here && s.id !== about),
  );

  useEffect(() => {
    document.title = PRODUCT_NAME;
    step.current
      ?.querySelector<HTMLElement>("button:not(:disabled), a[href]")
      ?.focus({ focusVisible: false });
  }, []);

  const make = (item: SpaceItem) => {
    setMaking(true);
    setSaid(undefined);
    makeDefault(api, item.id)
      .then(
        () => {
          setChosen(item.id);
          setSaid({ text: t("space.madeDefault", { name: item.name }), failed: false });
          // The button goes: the focus stays on the space it was for.
          step.current
            ?.querySelector<HTMLElement>(`[data-space="${item.id}"]`)
            ?.focus({ focusVisible: false });
        },
        (error: unknown) => {
          if (error instanceof SignedOut) auth.signedOut();
          else setSaid({ text: t("space.defaultFailed"), failed: true });
        },
      )
      .finally(() => {
        setMaking(false);
      });
  };

  return (
    <main className={look.stage}>
      <div ref={step} className={look.step} data-tempo="quick">
        <Gate className={`${look.mark} ${styles.gate}`} />
        <div
          className={look.words}
          data-part={part ?? partOf(lead)}
          data-lead={lead.kind}
          {...(lead.kind === "waiting" ? { "data-why": lead.space.why } : {})}
        >
          <LeadWords lead={lead} titleId={titleId} onOpened={onOpened} onChanged={onChanged} />
        </div>
        {rows.length === 0 ? null : (
          <section
            className={styles.spaces}
            aria-labelledby={lead.kind === "choose" ? titleId : labelId}
          >
            {lead.kind === "choose" ? null : (
              <p id={labelId} className={buttons.label}>
                {t("space.list")}
              </p>
            )}
            <ul className={styles.list}>
              {rows.map((item) => (
                <li key={item.id} className={styles.row}>
                  {task === undefined ? (
                    <Link
                      to="/s/$space/$view"
                      params={{ space: item.id, view: landingViewOf(item.name) }}
                      className={styles.go}
                      data-space={item.id}
                    >
                      <span dir="auto">{item.name}</span>
                    </Link>
                  ) : (
                    <Link
                      to="/s/$space/task/$task"
                      params={{ space: item.id, task }}
                      className={styles.go}
                      data-space={item.id}
                    >
                      <span dir="auto">{item.name}</span>
                    </Link>
                  )}
                  {item.id === chosen ? (
                    <span className={styles.tag}>{t("space.default")}</span>
                  ) : item.shipped === true ? (
                    <span className={styles.tag}>{t("space.shipped")}</span>
                  ) : offerDefault ? (
                    <Button
                      className={styles.make}
                      isDisabled={making}
                      aria-label={t("space.makeDefaultFor", { name: item.name })}
                      onPress={() => {
                        make(item);
                      }}
                    >
                      {t("space.makeDefault")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
            <p
              className={said?.failed === true ? buttons.error : styles.said}
              role={said?.failed === true ? "alert" : "status"}
              dir="auto"
            >
              {said?.text}
            </p>
          </section>
        )}
        {notes.length === 0 ? null : (
          <div className={look.notes}>
            <NotOpenNotes
              spaces={notes}
              className={styles.note}
              onOpened={onOpened}
              onChanged={onChanged}
            />
          </div>
        )}
        <div className={styles.adds}>
          {(["new", "open"] as const).map((mode) => (
            <Button
              key={mode}
              className={buttons.quiet}
              onPress={() => {
                setAdding(mode);
              }}
            >
              {t(mode === "new" ? "space.new" : "space.openFolder")}
            </Button>
          ))}
        </div>
      </div>
      <AddSpace mode={adding} onMode={setAdding} {...(here === undefined ? {} : { here })} />
    </main>
  );
}

/** The mark a lead's words carry where nothing else names them. */
function partOf(lead: Lead): string | undefined {
  switch (lead.kind) {
    case "closed":
      return "closed-space";
    case "waiting":
      return "waiting";
    default:
      return undefined;
  }
}

function LeadWords({
  lead,
  titleId,
  onOpened,
  onChanged,
}: {
  readonly lead: Lead;
  readonly titleId: string;
  readonly onOpened: (opened: Opened) => void;
  readonly onChanged: () => void;
}) {
  const t = useT();
  switch (lead.kind) {
    case "closed":
      return (
        <>
          <h1 id={titleId} className={look.title} dir="auto">
            {t("space.closedHere", closedValues(lead.closed))}
          </h1>
          <p className={look.lead}>{closedLine(t("space.closedLead"), lead.closed)}</p>
          <OpenAgain closed={lead.closed} primary onOpened={onOpened} />
        </>
      );
    case "waiting":
      return (
        <NotOpenLead
          space={lead.space}
          titleId={titleId}
          onOpened={onOpened}
          onChanged={onChanged}
        />
      );
    case "reload":
      return (
        <>
          <h1 id={titleId} className={look.title}>
            {t("space.notLoaded")}
          </h1>
          <p className={look.lead}>
            {lead.why === "unread"
              ? t("space.unread")
              : lead.why === "open"
                ? t("space.openNow")
                : t("space.goneBeforeLoad", { why: lead.why })}
          </p>
          <div className={ways.way}>
            <Button
              className={buttons.primary}
              onPress={() => {
                location.reload();
              }}
            >
              {t("space.goneBeforeLoadLoad")}
            </Button>
          </div>
        </>
      );
    case "unknown":
      return (
        <>
          <h1 id={titleId} className={look.title}>
            {t("space.notHere")}
          </h1>
          <p className={look.lead} data-part="unknown-space">
            {t("app.unknownSpace")}
          </p>
        </>
      );
    case "choose":
      return (
        <>
          <h1 id={titleId} className={look.title}>
            {t("app.pickSpace")}
          </h1>
          <p className={look.lead}>{t("app.pickLead")}</p>
        </>
      );
  }
}
