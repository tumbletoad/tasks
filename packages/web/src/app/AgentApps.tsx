// This machine's agent apps: what was found, and per app and home two switches, "Open tasks in
// this app" and "Give this app the TTasks tools". What turning them over changes is listed in plain
// words, with exactly what is written one click away, and nothing changes before Apply. Settings
// shows it as it stands, for a person who skipped or installs an app later.
//
// The first opening shows the usual choice made (every switch that can be on is on) as one row per
// app: its name, how it stands in plain words, and one switch for both. The two switches, the home,
// and exactly what is written are one quiet disclosure away.
//
// In Settings, an app's row that can run leads to its account's page, where its models are chosen
// for the picker (AgentModels).
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button, Heading, SwitchButton, SwitchField } from "react-aria-components";
import { Refused, SignedOut } from "../api.ts";
import { useT, type Translate } from "../i18n/intl.tsx";
import {
  appOn,
  applyApps,
  appTurnable,
  carryChoices,
  choose,
  chooseApp,
  chooseMore,
  chooseOff,
  initialChoices,
  moreChosen,
  offChosen,
  pendingOf,
  readApps,
  shownOn,
  switchKey,
  type Action,
  type AppRow,
  type AppsView,
  type Outcome,
  type Part,
  type PartName,
  type Pending,
  type Ready,
} from "./apps.ts";
import { AgentModels, ModelsEntry } from "./AgentModels.tsx";
import { AppMark } from "./AppMark.tsx";
import { classes } from "./css.ts";
import { listSpaces } from "./spaces.ts";
import { useAuth, useMachineApi } from "./session.tsx";
import settingsCss from "./Settings.module.css";
import css from "./Setup.module.css";

const styles = classes(css, [
  "actions",
  "app",
  "apps",
  "brief",
  "changes",
  "detail",
  "error",
  "head",
  "home",
  "how",
  "lead",
  "line",
  "list",
  "name",
  "note",
  "one",
  "primary",
  "promise",
  "quiet",
  "ready",
  "secondary",
  "state",
  "title",
  "why",
]);
const switches = classes(settingsCss, ["switch", "track", "thumb", "name"]);

/** A switch turned off whose entry stayed in its file: the tools are off all the same. */
interface Kept {
  readonly label: string;
  readonly file: string;
  /** The person changed the entry, so it is theirs; or setup has no record of it. */
  readonly whose: "own" | "edited" | "unrecorded";
}

/** A settings file a turning on left without its entry, while the app has the tools. */
interface LeftOut {
  readonly label: string;
  readonly file: string;
  readonly why: string;
}

/** A switch that was not turned over: its row, its home, and why. */
interface Failed {
  readonly key: string;
  readonly label: string;
  readonly home: string;
  readonly part: PartName;
  readonly reason: string;
  readonly field: string;
  /** The service did not confirm that the tools are off. */
  readonly unconfirmed: boolean;
  /** Setup's record file it could not write, or `none`. */
  readonly record: string;
}

/** What the last Apply came to, for the lines under the list. */
type Said =
  | {
      readonly kind: "done";
      readonly desktop: boolean;
      readonly kept: readonly Kept[];
      readonly left: readonly LeftOut[];
    }
  | {
      readonly kind: "partly";
      readonly failed: readonly Failed[];
      readonly kept: readonly Kept[];
      readonly left: readonly LeftOut[];
    }
  | { readonly kind: "stale" | "failed" | "unknown" | "busy" };

export function AgentApps({
  firstStart = false,
  propose = firstStart,
  onDone,
  onOpenChanged,
  headingLevel = 2,
  titled = true,
  overview,
}: {
  /** The first start: the usual choice made, Skip, and `onDone` once it is applied or skipped. */
  readonly firstStart?: boolean;
  /** Every switch that can be on is proposed on: the first start's first visit. */
  readonly propose?: boolean;
  readonly onDone?: () => void;
  /** What Open offers changed: the tab takes a fresh snapshot for its tiles. */
  readonly onOpenChanged?: () => void;
  readonly headingLevel?: 1 | 2;
  /** Has a heading of its own: Settings' window names it. */
  readonly titled?: boolean;
  /** What stands below the list of apps once it is read, and not on an account's page. */
  readonly overview?: ReactNode;
}) {
  const t = useT();
  const api = useMachineApi();
  const auth = useAuth();
  const detailId = useId();
  const [view, setView] = useState<AppsView | "failed" | undefined>(undefined);
  const [choices, setChoices] = useState<ReadonlyMap<string, Action>>(new Map());
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said | undefined>(undefined);
  const [details, setDetails] = useState(false);
  /** Each app's two switches, its home and its state in full: the first opening keeps them folded. */
  const [full, setFull] = useState(!firstStart);
  const fullId = useId();
  /** The row whose account's page shows in place of the list (Settings only). */
  const [account, setAccount] = useState<string | undefined>(undefined);
  /** The instance whose account's page was left: the way to it takes the focus again. */
  const cameFrom = useRef<string | undefined>(undefined);
  useEffect(() => {
    const key = cameFrom.current;
    if (account !== undefined || key === undefined) return;
    cameFrom.current = undefined;
    document
      .querySelector<HTMLElement>(`[data-part="models-entry"][data-instance="${CSS.escape(key)}"]`)
      ?.focus();
  }, [account]);
  /** At the first start Enter applies, or goes on: the apps are read, and the button has the focus. */
  const primary = useRef<HTMLButtonElement>(null);
  const loaded = view !== undefined && view !== "failed";
  useEffect(() => {
    if (firstStart && loaded) primary.current?.focus({ preventScroll: true });
  }, [firstStart, loaded]);

  const signedOut = useCallback(
    (error: unknown): boolean => {
      if (!(error instanceof SignedOut)) return false;
      auth.signedOut();
      return true;
    },
    [auth],
  );

  useEffect(() => {
    let current = true;
    readApps(api).then(
      (found) => {
        if (!current) return;
        setView(found);
        setChoices(initialChoices(found, propose));
      },
      (error: unknown) => {
        if (current && !signedOut(error)) setView("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [api, propose, signedOut]);

  /** The default space's name: a conversation started in an app itself works there. */
  const [home, setHome] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (firstStart) return;
    let current = true;
    listSpaces(api).then(
      (list) => {
        const id = list.default ?? (list.spaces.length === 1 ? list.spaces[0]?.id : undefined);
        if (current) setHome(list.spaces.find((s) => s.id === id)?.name);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, firstStart]);

  const heading = titled ? (
    <Heading level={headingLevel} className={styles.title}>
      {t("apps.title")}
    </Heading>
  ) : null;
  if (view === undefined) {
    return (
      <section className={styles.apps} data-first={firstStart || undefined} aria-busy="true">
        {heading}
        <p className={styles.lead}>{t("apps.looking")}</p>
      </section>
    );
  }
  if (view === "failed") {
    return (
      <>
        <section className={styles.apps} data-first={firstStart || undefined}>
          {heading}
          <p className={styles.error}>{t("apps.failed")}</p>
          {firstStart ? <FirstStartEnd t={t} onDone={onDone} /> : null}
        </section>
        {overview}
      </>
    );
  }

  const pending = pendingOf(view, choices);
  const opened = view.rows.find((row) => row.key === account);
  if (opened?.instance !== undefined) {
    const { instance } = opened;
    return (
      <AgentModels
        row={opened}
        instance={instance}
        headingLevel={headingLevel === 1 ? 2 : 3}
        onBack={() => {
          cameFrom.current = instance;
          setAccount(undefined);
        }}
      />
    );
  }
  const turn = (row: AppRow, part: PartName, on: boolean) => {
    setSaid(undefined);
    setChoices((before) => choose(view, before, row, part, on));
  };

  const apply = () => {
    if (busy || pending.length === 0) return;
    setBusy(true);
    setSaid(undefined);
    applyApps(api, pending)
      .then(
        (answer) => {
          if (!answer.applied) {
            // Something changed since it was shown: nothing was written, and this is how it is now.
            setView(answer.view);
            setChoices((before) => carryChoices(answer.view, before));
            setSaid({ kind: "stale" });
            return;
          }
          setView(answer.view);
          setChoices(initialChoices(answer.view, false));
          setDetails(false);
          const failed = answer.outcomes.filter((o) => o.result === "failed");
          const done = answer.outcomes.filter((o) => o.result === "done");
          const pendingOf = (o: Outcome) =>
            pending.find((p) => p.row.key === o.key && p.part === o.part);
          const whose = (why: string | undefined): Kept["whose"] =>
            why === "edited" ? "edited" : why === "foreign_entry" ? "unrecorded" : "own";
          const kept = done.flatMap((o): Kept[] => {
            const p = pendingOf(o);
            if (!o.kept || p === undefined) return [];
            if (o.files.length === 0) {
              return [{ label: p.row.label, file: p.found.file, whose: whose(o.reason) }];
            }
            return o.files.map((f) => ({ label: p.row.label, file: f.file, whose: whose(f.why) }));
          });
          // Each file a turning on left without its entry, the app's other files having it.
          const left = answer.outcomes.flatMap((o): LeftOut[] => {
            const p = pendingOf(o);
            return o.kept || p === undefined || !p.on
              ? []
              : o.files.map((f) => ({ label: p.row.label, file: f.file, why: f.why }));
          });
          // A failed one may have changed machine.toml too: the tiles follow either way.
          if (answer.outcomes.some((o) => o.part === "open")) onOpenChanged?.();
          if (failed.length > 0) {
            const rows = failed.flatMap((o): Failed[] => {
              const p = pendingOf(o);
              return p === undefined
                ? []
                : [
                    {
                      key: switchKey(o.key, o.part),
                      label: p.row.label,
                      home: p.row.home ?? "none",
                      part: o.part,
                      reason: o.reason ?? "other",
                      field: o.field ?? "none",
                      unconfirmed: o.unconfirmed,
                      record: o.record ?? "none",
                    },
                  ];
            });
            setSaid({ kind: "partly", failed: rows, kept, left });
            return;
          }
          const desktop = done.some(
            (o) =>
              o.part === "tools" &&
              pending.some((p) => p.row.key === o.key && p.row.app === "claude-desktop"),
          );
          setSaid({ kind: "done", desktop, kept, left });
          // A file left out is said before the space opens: Continue goes on from there.
          if (firstStart && left.length === 0) onDone?.();
        },
        (error: unknown) => {
          if (signedOut(error)) return;
          if (error instanceof Refused && error.code === "conflict") {
            setSaid({ kind: "busy" });
            return;
          }
          // Part of it may have been written: the page shows how things stand now, or says that it
          // could not tell.
          return readApps(api).then(
            (found) => {
              setView(found);
              setChoices((before) => carryChoices(found, before));
              setSaid({ kind: "failed" });
              onOpenChanged?.();
            },
            (again: unknown) => {
              if (!signedOut(again)) setSaid({ kind: "unknown" });
            },
          );
        },
      )
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <>
      <section className={styles.apps} data-first={firstStart || undefined} aria-busy={busy}>
        {heading}
        {firstStart ? null : <p className={styles.lead}>{t("apps.lead")}</p>}
        {home === undefined ? null : (
          <p className={styles.note} data-part="default-space">
            {t("apps.defaultSpace", { space: home })}
          </p>
        )}
        {view.record === undefined ? null : (
          <p className={styles.note} data-part="record">
            {t("apps.recordUnreadable", { file: view.record })}
          </p>
        )}
        {view.rows.length === 0 ? (
          <p className={firstStart ? styles.promise : styles.note}>
            {t(firstStart ? "apps.noneFirst" : "apps.none")}
          </p>
        ) : !full ? (
          <ul className={styles.brief} id={fullId}>
            {view.rows.map((row) => (
              <OneSwitch
                key={row.key}
                t={t}
                row={row}
                on={appOn(choices, row)}
                busy={busy}
                onChange={(on) => {
                  setSaid(undefined);
                  setChoices((before) => chooseApp(view, before, row, on));
                }}
              />
            ))}
          </ul>
        ) : (
          <ul className={styles.list} id={fullId}>
            {view.rows.map((row) => (
              <li key={row.key} className={styles.app} data-app={row.app}>
                <div className={styles.head}>
                  <span className={styles.name}>
                    <AppMark target={row.app} app={row.label} />
                    {row.label}
                  </span>
                  {row.home === null ? null : (
                    <span className={styles.home} data-machine="" dir="ltr">
                      {row.home}
                    </span>
                  )}
                </div>
                {row.ready === undefined ? null : <ReadyLine t={t} ready={row.ready} />}
                {row.byName ? (
                  <p className={styles.why} data-part="by-name">
                    {t("apps.byName", { label: row.label })}
                  </p>
                ) : null}
                {row.also.map((host) => (
                  <p key={host} className={styles.why}>
                    {t("apps.also", { host: host.replace("-", "_") })}
                  </p>
                ))}
                {(["open", "tools"] as const).map((part) => {
                  const found = row[part];
                  if (found === undefined) return null;
                  return (
                    <Switch
                      key={part}
                      t={t}
                      row={row}
                      part={part}
                      found={found}
                      on={shownOn(choices, row, part)}
                      offChosen={offChosen(choices, row, part)}
                      moreChosen={moreChosen(choices, row, part)}
                      busy={busy}
                      onChange={(on) => {
                        turn(row, part, on);
                      }}
                      onOff={(off) => {
                        setSaid(undefined);
                        setChoices((before) => chooseOff(before, row, part, off));
                      }}
                      onMore={(more) => {
                        setSaid(undefined);
                        setChoices((before) => chooseMore(before, row, part, more));
                      }}
                    />
                  );
                })}
                {firstStart || row.instance === undefined ? null : (
                  <ModelsEntry
                    instance={row.instance}
                    onOpen={() => {
                      setAccount(row.key);
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {firstStart && view.rows.length > 0 ? (
          <div className={styles.promise}>
            {pending.length === 0 ? null : (
              <p>{t("apps.promiseFirst", { turn: turnOf(pending) })}</p>
            )}
            <Button
              className={styles.quiet}
              aria-expanded={full}
              aria-controls={fullId}
              onPress={() => {
                setFull((open) => !open);
              }}
            >
              {t(full ? "apps.fewer" : "apps.every")}
            </Button>
          </div>
        ) : null}
        {pending.length === 0 || !full ? null : (
          <div className={styles.changes} data-part="changes">
            <Heading level={headingLevel + 1}>{t("apps.changes")}</Heading>
            <ul>
              {pending.map((p) => (
                <li key={switchKey(p.row.key, p.part)}>{changeText(t, p)}</li>
              ))}
            </ul>
            {/* The first opening's disclosure was opened to see exactly this. */}
            {firstStart ? null : (
              <div>
                <Button
                  className={styles.quiet}
                  aria-expanded={details}
                  aria-controls={detailId}
                  onPress={() => {
                    setDetails((open) => !open);
                  }}
                >
                  {t(details ? "apps.hideDetails" : "apps.showDetails")}
                </Button>
              </div>
            )}
            {details || firstStart ? (
              <pre id={detailId} className={styles.detail} dir="ltr">
                {pending.map((p) => [`# ${p.found.file}`, ...p.detail, ""].join("\n")).join("\n")}
              </pre>
            ) : null}
          </div>
        )}
        {said === undefined ? null : <SaidLine t={t} said={said} />}
        <div className={styles.actions}>
          {pending.length > 0 ? (
            <Button ref={primary} className={styles.primary} isDisabled={busy} onPress={apply}>
              {busy
                ? t("apps.applying")
                : firstStart
                  ? t("apps.goOn", { turn: turnOf(pending) })
                  : t("apps.apply")}
            </Button>
          ) : firstStart ? (
            <Button ref={primary} className={styles.primary} onPress={() => onDone?.()}>
              {t("apps.continue")}
            </Button>
          ) : null}
          {firstStart && pending.length > 0 ? (
            <Button className={styles.quiet} isDisabled={busy} onPress={() => onDone?.()}>
              {t("apps.skip")}
            </Button>
          ) : null}
        </div>
        <p className={styles.note}>{t(firstStart ? "apps.laterFirst" : "apps.signIn")}</p>
      </section>
      {overview}
    </>
  );
}

/** Whether the app is installed and signed in, and the command or page that comes next. */
function ReadyLine({ t, ready }: { readonly t: Translate; readonly ready: Ready }) {
  const version = ready.state === "not_installed" ? "none" : (ready.version ?? "none");
  const command =
    ready.state === "no_login" ? ready.login : ready.state === "unknown" ? ready.status : undefined;
  return (
    <p className={styles.ready} data-part="ready" data-state={ready.state}>
      {t("apps.ready", { state: ready.state, version })}
      {command === undefined ? (
        ready.state === "no_login" ? (
          <> {t("apps.loginOwn")}</>
        ) : null
      ) : (
        <>
          {" "}
          {t("apps.run", { what: ready.state === "no_login" ? "login" : "status" })}{" "}
          <code dir="ltr" {...(/[\\/]/u.test(command) ? { "data-machine": "" } : {})}>
            {command}
          </code>
        </>
      )}
      {ready.state === "no_login" ? <> {t("apps.loginOther")}</> : null}
      {ready.state === "not_installed" ? (
        <>
          {" "}
          <a href={ready.install} target="_blank" rel="noreferrer">
            {t("apps.install")}
          </a>
        </>
      ) : null}
    </p>
  );
}

/** Whether the pending choices only turn things on, as the first opening's usually do. */
const turnOf = (pending: readonly Pending[]): "on" | "other" =>
  pending.every((p) => p.on) ? "on" : "other";

/** How an app stands, in a word or two for the first opening's row. */
function stateOf(row: AppRow, on: boolean): string {
  if (!appTurnable(row)) return on ? "on" : "why";
  if (row.byName) return "by_name";
  const state = row.ready?.state ?? "found";
  return state === "login_found" ? "ready" : state;
}

/**
 * The first opening's row for an app: its name, how it stands, and one switch for both of its
 * switches. Not signed in is an ordinary first-day state: how to sign in is one quiet press away.
 */
function OneSwitch({
  t,
  row,
  on,
  busy,
  onChange,
}: {
  readonly t: Translate;
  readonly row: AppRow;
  readonly on: boolean;
  readonly busy: boolean;
  readonly onChange: (on: boolean) => void;
}) {
  const stateId = useId();
  const howId = useId();
  const [how, setHow] = useState(false);
  const ready = row.ready;
  return (
    <li className={styles.one} data-app={row.app}>
      <SwitchField
        className={styles.line}
        isSelected={on}
        isDisabled={busy || !appTurnable(row)}
        onChange={onChange}
        aria-describedby={stateId}
      >
        <SwitchButton className={switches.switch}>
          <span className={styles.name} dir="auto">
            <AppMark target={row.app} app={row.label} />
            {row.label}
          </span>
          <span className={switches.track} aria-hidden="true">
            <span className={switches.thumb} />
          </span>
        </SwitchButton>
      </SwitchField>
      <p id={stateId} className={styles.state} data-state={stateOf(row, on)}>
        {t("apps.state", { state: stateOf(row, on) })}
        {ready?.state === "no_login" ? (
          <Button
            className={styles.quiet}
            aria-expanded={how}
            aria-controls={howId}
            onPress={() => {
              setHow((open) => !open);
            }}
          >
            {t("apps.howSignIn")}
          </Button>
        ) : null}
      </p>
      {ready?.state === "no_login" && how ? (
        <div id={howId} className={styles.how}>
          {ready.login === undefined ? (
            <p>{t("apps.loginOwn")}</p>
          ) : (
            <>
              <p>{t("apps.signInLater")}</p>
              <code dir="ltr" {...(/[\\/]/u.test(ready.login) ? { "data-machine": "" } : {})}>
                {ready.login}
              </code>
            </>
          )}
          <p>{t("apps.signedInLater", { label: row.label })}</p>
        </div>
      ) : null}
    </li>
  );
}

/** One switch, and why it cannot be turned over here or what to know about it. */
function Switch({
  t,
  row,
  part,
  found,
  on,
  offChosen,
  moreChosen,
  busy,
  onChange,
  onOff,
  onMore,
}: {
  readonly t: Translate;
  readonly row: AppRow;
  readonly part: PartName;
  readonly found: Part;
  readonly on: boolean;
  /** The person chose to turn off its access while the switch shows off. */
  readonly offChosen: boolean;
  /** The person chose to write the entry where it is still needed while the switch shows on. */
  readonly moreChosen: boolean;
  readonly busy: boolean;
  readonly onChange: (on: boolean) => void;
  readonly onOff: (off: boolean) => void;
  readonly onMore: (more: boolean) => void;
}) {
  const whyId = useId();
  const why = found.why;
  return (
    <>
      <SwitchField
        isSelected={on}
        isDisabled={busy || found.change === null}
        onChange={onChange}
        {...(why === undefined ? {} : { "aria-describedby": whyId })}
      >
        <SwitchButton className={switches.switch}>
          <span className={switches.track} aria-hidden="true">
            <span className={switches.thumb} />
          </span>
          <span className={switches.name}>
            {t(part === "open" ? "apps.open" : "apps.tools", { label: row.label })}
          </span>
        </SwitchButton>
      </SwitchField>
      {why === undefined ? null : (
        <p id={whyId} className={styles.why}>
          {t("apps.why", {
            why,
            on: found.on ? "yes" : "no",
            fix: found.change === "add" ? "yes" : "no",
            off: found.off === undefined ? "no" : "yes",
            file: found.file,
          })}
        </p>
      )}
      {found.files.map((f) => (
        <p key={f.file} className={styles.why} data-part="file">
          {t("apps.fileWhy", {
            file: f.file,
            why: f.why ?? "none",
            // With the tools on, the button below writes it.
            on: found.on ? "none" : (f.on ?? "none"),
          })}
        </p>
      ))}
      {found.off === undefined ? null : (
        <Button
          className={styles.quiet}
          isDisabled={busy}
          data-part="turn-off"
          onPress={() => {
            onOff(!offChosen);
          }}
        >
          {t(offChosen ? "apps.keepAccess" : "apps.turnOff", {
            label: row.label,
            access: found.off.access ? "yes" : "no",
          })}
        </Button>
      )}
      {found.more === undefined || !found.on ? null : (
        <Button
          className={styles.quiet}
          isDisabled={busy}
          data-part="more"
          onPress={() => {
            onMore(!moreChosen);
          }}
        >
          {t(moreChosen ? "apps.keepAsIs" : "apps.more", {
            label: row.label,
            several: found.files.length > 0 ? "yes" : "no",
          })}
        </Button>
      )}
    </>
  );
}

/** A switch turned over, in plain words, with the files it changes. */
function changeText(t: Translate, p: Pending): string {
  // Several files: each is named before its lines (`# <file>`).
  const named = p.detail.filter((l) => l.startsWith("# ")).map((l) => l.slice(2));
  return t("apps.change", {
    part: p.part,
    on: p.on ? "yes" : "no",
    label: p.row.label,
    file: named.length > 0 ? named.join(", ") : p.found.file,
  });
}

const KEPT = {
  own: "apps.kept",
  edited: "apps.keptEdited",
  unrecorded: "apps.keptUnrecorded",
} as const;

/**
 * Each entry a turning off left in its file, and each file a turning on left without one: where it
 * is, and why.
 */
function KeptLines({
  t,
  kept,
  left,
}: {
  readonly t: Translate;
  readonly kept: readonly Kept[];
  readonly left: readonly LeftOut[];
}) {
  return (
    <>
      {kept.map((k) => (
        <p key={k.label + k.file} className={styles.note} data-part="kept">
          {t(KEPT[k.whose], { label: k.label, file: k.file })}
        </p>
      ))}
      {left.map((l) => (
        <p key={l.label + l.file} className={styles.note} data-part="left-out">
          {t("apps.leftOut", { label: l.label, file: l.file, why: l.why })}
        </p>
      ))}
    </>
  );
}

function SaidLine({ t, said }: { readonly t: Translate; readonly said: Said }) {
  switch (said.kind) {
    case "done":
      return (
        <div role="status">
          <p className={styles.note}>{t(said.desktop ? "apps.doneDesktop" : "apps.done")}</p>
          <KeptLines t={t} kept={said.kept} left={said.left} />
        </div>
      );
    case "partly":
      return (
        <div role="alert">
          <p className={styles.error}>{t("apps.partly")}</p>
          <ul className={styles.error} data-part="failed">
            {said.failed.map((f) => (
              <li key={f.key}>
                {t("apps.failedRow", {
                  label: f.label,
                  home: f.home,
                  part: f.part,
                  reason: f.reason,
                  field: f.field,
                  unconfirmed: f.unconfirmed ? "yes" : "no",
                  record: f.record,
                })}
              </li>
            ))}
          </ul>
          <KeptLines t={t} kept={said.kept} left={said.left} />
        </div>
      );
    default:
      return (
        <p className={styles.error} role="alert">
          {t(
            said.kind === "stale"
              ? "apps.stale"
              : said.kind === "busy"
                ? "apps.busy"
                : said.kind === "unknown"
                  ? "apps.unknown"
                  : "apps.applyFailed",
          )}
        </p>
      );
  }
}

function FirstStartEnd({
  t,
  onDone,
}: {
  readonly t: Translate;
  readonly onDone?: (() => void) | undefined;
}) {
  return (
    <div className={styles.actions}>
      <Button className={styles.primary} onPress={() => onDone?.()}>
        {t("apps.continue")}
      </Button>
    </div>
  );
}
