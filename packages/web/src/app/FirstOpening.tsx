// The first opening of TTasks on a machine with no space open: a welcome, the space's name (or the
// folder of one the person has), the agent apps, the look, and then the Inbox with the New task
// field ready, where the first task shows as soon as it is written. A person who made a new space
// is advised the tutorial first, and may skip it; one who opened a space they had is offered it in
// a line under the look. One step at a time, in the middle of the window, each arriving with the
// same calm movement. A step takes the focus as it starts to show; only the first welcome's button
// that makes a new space waits, for its lines to be read. Enter goes on, Escape goes back where
// there is a way back. The space switcher's New space uses the same form without any of this. The
// spaces found in the folder new spaces go to are offered on the welcome and in Open your space, by
// name. The first opening shows once they are known: arriving after the welcome, they would move
// its buttons from under a press. A space of the person's that did not open takes the greeting's
// place, with its way out first, so nobody takes a space that waits, such as for its upgrade, for
// one that is gone.
import { useNavigate } from "@tanstack/react-router";
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button } from "react-aria-components";
import type { FoundSpace, MadeSpace, WayOutAnswer } from "../api.ts";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { formatInstant, type Clock } from "@ttasks/client/today";
import { useClock } from "../row/useClock.ts";
import { AgentApps } from "./AgentApps.tsx";
import { classes } from "./css.ts";
import { useFocusOnOpen } from "./focus.ts";
import { anyFound, FoundSpaces, useFoundSpaces } from "./FoundSpaces.tsx";
import { Gate } from "./Gate.tsx";
import { BackIcon } from "./Icons.tsx";
import css from "./FirstOpening.module.css";
import { openedFor } from "./opened.ts";
import type { ClosedSpace } from "../api.ts";
import { closedLine, closedValues, OpenAgain } from "./closed.tsx";
import { useMachineApi } from "./session.tsx";
import { SpaceForm } from "./SpaceForm.tsx";
import setup from "./Setup.module.css";
import type { NotOpen } from "./spaces.ts";
import { ThemeCards } from "./ThemeCards.tsx";
import { useTutorial } from "./tutorial.ts";
import { UseHere } from "./UseHere.tsx";
import { withFolders } from "./folders.tsx";
import { WayOut } from "./WayOut.tsx";

const styles = classes(css, [
  "back",
  "begin",
  "found",
  "go",
  "greeting",
  "head",
  "lead",
  "look",
  "mark",
  "notes",
  "stage",
  "step",
  "title",
  "welcome",
  "words",
]);
const buttons = classes(setup, ["error", "primary", "quiet", "secondary"]);

type Step =
  | { readonly kind: "welcome" }
  | { readonly kind: "name" }
  | { readonly kind: "open" }
  | {
      readonly kind: "apps";
      readonly made: MadeSpace;
      readonly own: Own;
      /** Back from the look: the choice was made, and what is in effect shows. */
      readonly back?: true;
    }
  | { readonly kind: "look"; readonly made: MadeSpace; readonly own: Own }
  | { readonly kind: "tutorial"; readonly made: MadeSpace };

/**
 * Whether the person had a space of their own before this opening: the tutorial is advised to a
 * person who had none ("new"), and offered in a line to one who had. The spaces that come with the
 * app are none of theirs, also when this opening opens one of them.
 */
export type Own = "new" | "had";

/**
 * What this computer held before the opening: `found`, the spaces found in its spaces folder, and
 * `opened`, the folder this opening opened, if any. A folder not found there counts as the person's.
 */
export function ownBefore(found: readonly FoundSpace[], opened: string | undefined): Own {
  if (found.some((space) => space.shipped !== true)) return "had";
  if (opened === undefined) return "new";
  return found.some((space) => space.folder === opened) ? "new" : "had";
}

/** Where Back and Escape lead: before the space exists, and from the look to the apps. */
function backOf(step: Step): Step | undefined {
  switch (step.kind) {
    case "name":
    case "open":
      return { kind: "welcome" };
    case "look":
      return { kind: "apps", made: step.made, own: step.own, back: true };
    case "tutorial":
      return { kind: "look", made: step.made, own: "new" };
    default:
      return undefined;
  }
}

/** The part of the day a greeting names, on the page's clock. */
function partOfDay(clock: Clock): "morning" | "afternoon" | "evening" {
  const hour = Number(formatInstant(clock.now, clock, { hour: "2-digit", hourCycle: "h23" }));
  return hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 18 ? "afternoon" : "evening";
}

export function FirstOpening({
  notes,
  closed,
  waiting,
}: {
  readonly notes: ReactNode;
  /** The space this tab closed on its way here: the welcome says so and offers it first. */
  readonly closed?: ClosedSpace;
  /** A space of the person's that did not open: the welcome says why and offers its way out. */
  readonly waiting?: Waiting;
}) {
  const offered = closed?.folder;
  const t = useT();
  const navigate = useNavigate();
  const api = useMachineApi();
  const all = useFoundSpaces(api);
  // The space just closed heads the welcome, so its list leaves it out; the folder chooser has it.
  const found = useMemo(
    () =>
      all === undefined || offered === undefined
        ? all
        : { spaces: all.spaces.filter((space) => space.folder !== offered) },
    [all, offered],
  );
  const ownOf = (opened: string | undefined): Own => ownBefore(all?.spaces ?? [], opened);
  /** A found space is opening from the welcome. */
  const [opening, setOpening] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "welcome" });
  /** The welcome came once: back on it, it arrives as every other step does. */
  const [again, setAgain] = useState(false);
  const back = backOf(step);
  const go = (next: Step) => {
    if (step.kind === "welcome") setAgain(true);
    setStep(next);
  };

  const toList = (made: MadeSpace) => {
    openedFor(made.id, made.copy);
    void navigate({
      to: "/s/$space/$view",
      params: { space: made.id, view: "inbox" },
      replace: true,
      state: { welcomed: true },
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || back === undefined) return;
    event.preventDefault();
    go(back);
  };

  if (found === undefined) return <main className={styles.stage} />;
  return (
    <main className={styles.stage}>
      {/* A new key per step: each one arrives afresh, with the same movement. */}
      <div
        key={step.kind}
        className={styles.step}
        data-step={step.kind}
        data-again={again || undefined}
        onKeyDown={onKeyDown}
      >
        {back === undefined ? null : (
          <Button
            className={styles.back}
            onPress={() => {
              go(back);
            }}
          >
            <BackIcon />
            {t("start.back")}
          </Button>
        )}
        {step.kind === "welcome" ? (
          <Welcome
            {...(closed === undefined ? {} : { closed })}
            {...(waiting === undefined ? {} : { waiting })}
            notes={notes}
            found={anyFound(found)}
            offered={
              <FoundSpaces
                api={api}
                found={found}
                busy={opening}
                onBusy={setOpening}
                className={styles.found}
                onMade={(made, opened) => {
                  go({ kind: "apps", made, own: ownOf(opened) });
                }}
              />
            }
            onBegin={() => {
              go({ kind: "name" });
            }}
            onOpen={() => {
              go({ kind: "open" });
            }}
          />
        ) : step.kind === "name" || step.kind === "open" ? (
          <>
            <Head
              title={step.kind === "name" ? "start.nameTitle" : "start.openFirstTitle"}
              lead={step.kind === "name" ? "start.lead" : "start.openLead"}
            />
            <SpaceForm
              mode={step.kind === "name" ? "new" : "open"}
              found={all}
              onMade={(made, opened) => {
                go({ kind: "apps", made, own: ownOf(opened) });
              }}
            />
          </>
        ) : step.kind === "apps" ? (
          <>
            <Head title="apps.titleFirst" lead="apps.leadFirst" />
            {step.made.notRemembered === undefined ? null : (
              <p className={buttons.error} role="alert">
                {step.made.notRemembered}
              </p>
            )}
            <AgentApps
              firstStart
              propose={step.back !== true}
              titled={false}
              headingLevel={1}
              onDone={() => {
                go({ kind: "look", made: step.made, own: step.own });
              }}
            />
          </>
        ) : step.kind === "look" ? (
          <Look
            own={step.own}
            onDone={() => {
              if (step.own === "new") go({ kind: "tutorial", made: step.made });
              else toList(step.made);
            }}
            onBack={() => {
              go({ kind: "apps", made: step.made, own: step.own, back: true });
            }}
          />
        ) : (
          <Advised
            onSkip={() => {
              toList(step.made);
            }}
          />
        )}
      </div>
    </main>
  );
}

function Head({ title, lead }: { readonly title: MessageId; readonly lead: MessageId }) {
  const t = useT();
  return (
    <header className={styles.head}>
      <h1 className={styles.title}>{t(title)}</h1>
      <p className={styles.lead}>{t(lead)}</p>
    </header>
  );
}

/**
 * Whether the welcome's lines are all there: at once when they do not fade in (reduced motion, or
 * the welcome come back to), else once the last one has.
 */
function useLinesShown() {
  const lines = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    const playing = (lines.current?.getAnimations({ subtree: true }) ?? []).filter(
      (animation) => Number(animation.effect?.getComputedTiming().endTime) > 0,
    );
    if (playing.length === 0) {
      setShown(true);
      return;
    }
    let current = true;
    const done = () => {
      if (current) setShown(true);
    };
    Promise.all(playing.map((animation) => animation.finished)).then(done, done);
    return () => {
      current = false;
    };
  }, []);
  return { lines, shown };
}

/**
 * The gate, a greeting for the time of day, what TTasks is for, and the way on. It holds the focus
 * itself, so Enter goes on without a ring drawn around the button at first sight. The first time,
 * making a new space waits until the lines have come; a space the person has opens at any moment.
 * When a space of the person's was found, it is the way on and making a new one comes second:
 * Enter makes none, and Tab reaches the found space first.
 */
function Welcome({
  closed,
  waiting,
  notes,
  found,
  offered,
  onBegin,
  onOpen,
}: {
  /** A space the tab just closed: said in place of the greeting, and Open again is the way on. */
  readonly closed?: ClosedSpace;
  /** A space that did not open: said in place of the greeting, and its way out is the way on. */
  readonly waiting?: Waiting;
  readonly notes: ReactNode;
  /** Whether a space of the person's was found on this machine. */
  readonly found: boolean;
  /** The spaces found, offered by name. */
  readonly offered: ReactNode;
  readonly onBegin: () => void;
  readonly onOpen: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const self = useFocusOnOpen<HTMLElement>();
  const clock = useClock(false);
  const [part] = useState(() => partOfDay(clock));
  const { lines, shown } = useLinesShown();
  // Making a new space comes second to a space the person has.
  const second = found || closed !== undefined || waiting !== undefined;
  return (
    <section
      ref={self}
      tabIndex={-1}
      aria-labelledby={titleId}
      className={styles.welcome}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.target !== event.currentTarget) return;
        event.preventDefault();
        if (shown && !found && closed === undefined && waiting === undefined) onBegin();
      }}
    >
      <Gate className={styles.mark} />
      {waiting !== undefined ? (
        <div ref={lines} className={styles.words} data-part="waiting" data-why={waiting.space.why}>
          <NotOpenLead {...waiting} titleId={titleId} />
        </div>
      ) : closed === undefined ? (
        <div ref={lines} className={styles.words}>
          <p className={styles.greeting}>{t("start.greeting", { time: part })}</p>
          <h1 id={titleId} className={styles.title}>
            {t("start.welcome")}
          </h1>
          <p className={styles.lead}>{t("start.welcomeLead")}</p>
        </div>
      ) : (
        <div ref={lines} className={styles.words} data-part="closed-space">
          <h1 id={titleId} className={styles.title} dir="auto">
            {t("space.closed", closedValues(closed))}
          </h1>
          <p className={styles.lead}>{closedLine(t("space.closedLead"), closed)}</p>
          <OpenAgain closed={closed} primary />
        </div>
      )}
      {offered}
      <div className={styles.go}>
        <Button
          className={`${second ? buttons.secondary : buttons.primary} ${styles.begin}`}
          isDisabled={!shown}
          onPress={onBegin}
        >
          {t(second ? "start.beginNew" : "start.begin")}
        </Button>
        <Button className={buttons.quiet} onPress={onOpen}>
          {t("start.haveOne")}
        </Button>
      </div>
      {notes === null ? null : <div className={styles.notes}>{notes}</div>}
    </section>
  );
}

/** A space that did not open, the callbacks of its way out, as the welcome leads with it. */
export interface Waiting {
  readonly space: NotOpen;
  /** Its way out got it open: it is served now. */
  readonly onOpened: (answer: WayOutAnswer) => void;
  /** It is in another state than the welcome says: the list is read again. */
  readonly onChanged: () => void;
}

/**
 * A space that did not open, as the welcome's title: its name, why in the service's words, and the
 * one button that gets it out, or Use it on this computer for a space another computer used last.
 */
export function NotOpenLead({
  space,
  titleId,
  onOpened,
  onChanged,
}: Waiting & { readonly titleId: string }) {
  const t = useT();
  if (space.usable !== undefined && space.id !== undefined && space.name !== undefined) {
    return <UseHere space={space.id} name={space.name} copy={space.usable} />;
  }
  return (
    <>
      <h1 id={titleId} className={styles.title} dir="auto">
        {space.name === undefined
          ? t("space.unnamedNotOpenTitle")
          : t("space.notOpenTitle", { name: space.name })}
      </h1>
      <p className={styles.lead} dir="auto">
        {withFolders(space.message ?? t("space.way", { why: space.why }))}
      </p>
      {space.action === undefined || space.id === undefined || space.folder === undefined ? null : (
        <WayOut
          space={space.id}
          folder={space.folder}
          action={space.action}
          name={space.name}
          primary
          onDone={onOpened}
          onChanged={onChanged}
        />
      )}
    </>
  );
}

/**
 * The three looks; the chosen one shows at once, and Enter goes on: to the tutorial's advice after
 * a new space, else to the list. The cards keep the
 * keys they are pressed with to themselves, so Enter and Escape are taken before they reach them.
 */
function Look({
  own,
  onDone,
  onBack,
}: {
  readonly own: Own;
  readonly onDone: () => void;
  readonly onBack: () => void;
}) {
  const t = useT();
  return (
    <div
      className={styles.look}
      onKeyDownCapture={(event) => {
        if (event.target instanceof HTMLButtonElement) return;
        if (event.key === "Enter") onDone();
        else if (event.key === "Escape") onBack();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <Head title="start.lookTitle" lead="start.lookLead" />
      <ThemeCards label={{ hidden: t("start.lookTitle") }} focused />
      <div className={styles.go}>
        <Button className={buttons.primary} onPress={onDone}>
          {t(own === "new" ? "start.next" : "start.toList")}
        </Button>
      </div>
      {own === "had" ? <Invited /> : null}
    </div>
  );
}

/**
 * The tutorial, advised to a person who just made their first space: its own step, with the way
 * past it beside. Enter starts it, as the button that has the focus.
 */
function Advised({ onSkip }: { readonly onSkip: () => void }) {
  const t = useT();
  const { start, busy, failed } = useTutorial();
  const first = useFocusOnOpen<HTMLButtonElement>();
  return (
    <>
      <header className={styles.head}>
        <p className={styles.greeting}>{t("tutorial.recommended")}</p>
        <h1 className={styles.title}>{t("tutorial.title")}</h1>
        <p className={styles.lead}>{t("tutorial.lead")}</p>
      </header>
      <div className={styles.go}>
        <Button ref={first} className={buttons.primary} isDisabled={busy} onPress={start}>
          {t(busy ? "tutorial.starting" : "tutorial.start")}
        </Button>
        <Button className={buttons.quiet} isDisabled={busy} onPress={onSkip}>
          {t("tutorial.skip")}
        </Button>
      </div>
      {failed === undefined ? null : (
        <p className={buttons.error} role="alert">
          {failed}
        </p>
      )}
      <p className={styles.notes}>{t("tutorial.later")}</p>
    </>
  );
}

/** The tutorial, offered in a line to a person who opened a space they had. */
function Invited() {
  const t = useT();
  const { start, busy, failed } = useTutorial();
  return (
    <div className={styles.notes} data-part="tutorial-invite">
      <p>{t("tutorial.invite")}</p>
      <Button className={buttons.quiet} isDisabled={busy} onPress={start}>
        {t(busy ? "tutorial.starting" : "tutorial.start")}
      </Button>
      {failed === undefined ? null : (
        <p className={buttons.error} role="alert">
          {failed}
        </p>
      )}
    </div>
  );
}
