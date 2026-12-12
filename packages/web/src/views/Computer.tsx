// What the Agent Monitor (TTAM Core) sees. Under the Agents page's own rows, "On this computer":
// every agent running here with its state that the rows above do not show already, each with a
// link to the task TTasks started it for when it has one (in this space or another). It comes
// below the rows so that its arrival never moves what the person reads. And "Plan usage", each
// account's limits, in its own window from the side menu's foot. A monitor that is missing or does
// not fit, which a damaged install has, shows one quiet line in either. While one watches, the tab
// tells the service, which asks the monitor at the tab's pace; the picture lives in memory only
// and is dropped when the last of them unmounts.
//
// Each state says what it is in words: what needs you first, then what works, then the rest in
// the order they started, so a new agent joins at the end of its group. Unknown is shown as
// unknown, never as idle.
import { Link } from "@tanstack/react-router";
import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppMark } from "../app/AppMark.tsx";
import { classes } from "../app/css.ts";
import { useMachine } from "../app/machine.ts";
import { SettingsLink } from "../app/settings-address.tsx";
import { Session } from "../context.ts";
import { useT, type Translate } from "../i18n/intl.tsx";
import type {
  AgentsAccount,
  AgentsSession,
  AgentsTask,
  AgentsView,
  MonitorWindow,
} from "../store/agents.ts";
import type { Instance } from "@ttasks/contracts/runs";
import { runLabel } from "../task/runs.ts";
import type { TaskAgent } from "./agents-merge.ts";
import css from "./Computer.module.css";

const styles = classes(css, [
  "part",
  "heading",
  "line",
  "note",
  "list",
  "item",
  "agents",
  "agent",
  "top",
  "title",
  "state",
  "meta",
  "nested",
  "inner",
  "account",
  "app",
  "windows",
  "window",
  "bar",
  "fill",
  "figure",
  "usage",
]);

/** How often ages move on the page while it is shown. */
const TICK_MS = 15_000;

/** The order of states in "On this computer": what needs the person, then what works. */
const RANK: Readonly<Record<string, number>> = { waiting: 0, working: 1 };

/** A span of time in the page's short words: "under a minute", "5 min", "2 h 5 min", "3 d 4 h". */
function spanOf(ms: number, t: Translate): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return t("computer.spanNow");
  if (minutes < 60) return t("computer.spanMinutes", { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("computer.spanHours", { hours, minutes: minutes % 60 });
  return t("computer.spanDays", { days: Math.floor(hours / 24), hours: hours % 24 });
}

/** The sessions in the order the page shows them. */
function sessionOrder(sessions: readonly AgentsSession[]): AgentsSession[] {
  return [...sessions].sort(
    (a, b) =>
      (RANK[a.activity] ?? 2) - (RANK[b.activity] ?? 2) ||
      (b.ageMs ?? -1) - (a.ageMs ?? -1) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
}

const partsOf = (folder: string): string[] =>
  folder
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .filter((part) => part !== "");

/** A folder's label shows at most this many of its last parts, and this many characters. */
const LABEL_PARTS = 3;
const LABEL_CHARS = 40;

/**
 * Each folder by as few of its last parts as tell it apart from the others: its own name, which
 * names a project, and more of its path only where two folders share that name, up to
 * LABEL_PARTS parts and LABEL_CHARS characters. What it leaves out is behind "…"; the whole path
 * is the label's tip.
 */
function folderLabels(folders: readonly string[]): Map<string, string> {
  const unique = [...new Set(folders)];
  const parts = new Map(unique.map((f) => [f, partsOf(f)]));
  const tail = (folder: string, n: number): string =>
    (parts.get(folder) ?? []).slice(-n).join("/") || folder;
  const out = new Map<string, string>();
  for (const folder of unique) {
    const own = Math.min(parts.get(folder)?.length ?? 1, LABEL_PARTS);
    let n = 1;
    while (
      n < own &&
      unique.some((other) => other !== folder && tail(other, n) === tail(folder, n))
    ) {
      n += 1;
    }
    const shown = tail(folder, n);
    const label = n > 1 && n < (parts.get(folder)?.length ?? 1) ? `…/${shown}` : shown;
    out.set(folder, label.length <= LABEL_CHARS ? label : `…${label.slice(1 - LABEL_CHARS)}`);
  }
  return out;
}

/** Ages move on while the page is shown, once every TICK_MS. */
function useNow(): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(performance.now());
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

/**
 * A monitor that is missing or does not fit, which a damaged install has: the one quiet line that
 * stands for what `part` shows, the agents on this computer or the plans' usage.
 */
function noteOf(view: AgentsView, t: Translate, part: "agents" | "usage"): string | undefined {
  const trouble = view.trouble;
  if (view.picture !== null || trouble === null) return undefined;
  return trouble.kind === "missing" || trouble.kind === "does_not_fit"
    ? t("computer.damaged", { problem: trouble.kind, part })
    : undefined;
}

/**
 * The line of "On this computer". A view that is not current says why when the monitor is the
 * cause (the page's own bar says it for the feed) and how old the picture is; a current one says
 * what TTAM is doing, or nothing.
 */
function statusOf(view: AgentsView, current: boolean, t: Translate, since: number): string {
  const { picture, trouble } = view;
  if (!current) {
    const cause =
      trouble?.kind === "slow" || trouble?.kind === "failed"
        ? t("computer.trouble", { kind: trouble.kind })
        : undefined;
    const old =
      picture === null
        ? cause === undefined
          ? t("computer.paused")
          : undefined
        : t("computer.old", { age: spanOf(since, t) });
    return [cause, old].filter((line) => line !== undefined).join(" ");
  }
  if (picture === null) return t("computer.looking");
  if (picture.settling) return t("computer.settling");
  if (picture.sessions.length === 0) return t("computer.empty");
  return "";
}

function App({ app, name }: { readonly app: string; readonly name: string }) {
  const t = useT();
  return (
    <span className={styles.app}>
      <AppMark target={app} />
      {t("computer.app", { app, name })}
    </span>
  );
}

/**
 * Which account: the name Settings gives its home, which names the app, or for a home TTasks does
 * not know the app and the home's label.
 */
function Account({ of }: { readonly of: AgentsAccount | AgentsSession }) {
  if (of.known) {
    return (
      <span className={styles.app}>
        <AppMark target={of.app} />
        {of.account}
      </span>
    );
  }
  return (
    <>
      <App app={of.app} name={of.appName} />
      <span>{of.account}</span>
    </>
  );
}

/** The task TTasks started the agent for: a link that opens it on its own space's Agents page. */
/** The task, project or space the agent started on, linked to its page. */
function TaskLink({ task, here }: { readonly task: AgentsTask; readonly here: boolean }) {
  const t = useT();
  if (task.kind === "project") {
    return (
      <Link
        to="/s/$space/project/$project"
        params={{ space: task.space, project: task.id }}
        data-part="session-task"
        dir="auto"
      >
        {here
          ? t("computer.projectHere", { title: task.ref })
          : t("computer.projectThere", { title: task.ref, space: task.spaceName })}
      </Link>
    );
  }
  if (task.kind === "space") {
    return (
      <Link
        to="/s/$space/$view"
        params={{ space: task.space, view: "library" }}
        data-part="session-task"
        dir="auto"
      >
        {t("computer.spaceLink", { space: task.spaceName })}
      </Link>
    );
  }
  return (
    <Link
      to="/s/$space/$view"
      params={{ space: task.space, view: "agents" }}
      search={{ task: task.ref }}
      data-part="session-task"
    >
      {here
        ? t("computer.taskHere", { ref: task.ref })
        : t("computer.taskThere", { ref: task.ref, space: task.spaceName })}
    </Link>
  );
}

function SessionItem({
  session,
  state = session.activity,
  since,
  folder,
  space,
}: {
  readonly session: AgentsSession;
  /** What it does, where TTasks knows better than the monitor: a background run's own state. */
  readonly state?: string;
  readonly since: number;
  /** The folder as this list names it. */
  readonly folder: string | undefined;
  /** The space on screen; null beneath its task's row, which names the task already. */
  readonly space: string | undefined | null;
}) {
  const t = useT();
  const age = session.ageMs === null ? undefined : spanOf(session.ageMs + since, t);
  const beneath = space === null;
  return (
    <li
      className={beneath ? styles.agent : styles.item}
      data-part={beneath ? "agent" : "session"}
      data-state={state}
    >
      <div className={styles.top}>
        <span className={styles.title}>{session.title}</span>
        <span className={styles.state} data-state={state}>
          {t("computer.state", { state })}
        </span>
      </div>
      <div className={`${styles.meta} facts`}>
        <Account of={session} />
        {session.folder === null ? null : (
          <span title={session.folder} data-machine="">
            {folder}
          </span>
        )}
        {age === undefined ? null : <span>{t("computer.started", { age })}</span>}
        {session.task === null || beneath ? null : (
          <TaskLink task={session.task} here={session.task.space === space} />
        )}
      </div>
      {session.nested.length === 0 ? null : (
        <ul
          className={styles.nested}
          aria-label={t("computer.nested", { count: session.nested.length })}
        >
          {session.nested.map((inner) => (
            <li key={inner.key} className={styles.inner} data-part="nested">
              <span className={styles.title}>{inner.title}</span>
              <span className={`${styles.meta} facts`}>
                <span>{t("computer.kind", { kind: inner.kind })}</span>
                <span className={styles.state} data-state={inner.activity}>
                  {t("computer.state", { state: inner.activity })}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Every agent of a task, beneath its row, each in its own state with the agents inside it. A
 * picture that is not current mutes their states, as it mutes "On this computer".
 */
export function TaskAgents({
  agents,
  current,
  instances,
}: {
  readonly agents: readonly TaskAgent[];
  readonly current: boolean;
  /** The space's agent instances, which name a background run. */
  readonly instances: readonly Instance[];
}) {
  const t = useT();
  const { live } = useContext(Session);
  const { view, at } = useSyncExternalStore(live.agents.subscribe, live.agents.getState);
  const now = useNow();
  const since = Math.max(0, Math.max(now, at) - at) + (view?.picture?.ageMs ?? 0);
  const folders = useMemo(
    () => folderLabels(agents.flatMap((a) => (a.session?.folder ? [a.session.folder] : []))),
    [agents],
  );
  return (
    <ul
      className={styles.agents}
      aria-label={t("agents.of", { count: agents.length })}
      data-part="task-agents"
      data-stale={!current || undefined}
    >
      {agents.map((agent) =>
        agent.session === null ? (
          <li key={agent.key} className={styles.agent} data-part="agent" data-state={agent.state}>
            <div className={styles.top}>
              <span className={styles.title}>
                {agent.instance === undefined
                  ? t("agents.kind", { kind: agent.started })
                  : runLabel({ instance: agent.instance }, instances)}
              </span>
              <span className={styles.state} data-state={agent.state}>
                {t("computer.state", { state: agent.state })}
              </span>
            </div>
          </li>
        ) : (
          <SessionItem
            key={agent.key}
            session={agent.session}
            state={agent.state}
            since={since}
            folder={agent.session.folder === null ? undefined : folders.get(agent.session.folder)}
            space={null}
          />
        ),
      )}
    </ul>
  );
}

/** A limit read this much before or after its account says how old its own reading is. */
const OWN_AGE_MS = 60_000;

function WindowLine({
  window: w,
  since,
  accountAgeMs,
}: {
  readonly window: MonitorWindow;
  readonly since: number;
  readonly accountAgeMs: number | null;
}) {
  const t = useT();
  const percent = Math.round(Math.min(100, Math.max(0, w.usedPercent)));
  const resets = w.resetsInMs === null ? undefined : w.resetsInMs - since;
  return (
    <li className={styles.window} data-part="window" data-limited={w.limited || undefined}>
      <span className={`${styles.meta} facts`}>
        <span>{t("computer.window", { kind: w.kind })}</span>
        {w.scope === null ? null : <span>{w.scope}</span>}
        {w.label === null ? null : <span>{w.label}</span>}
      </span>
      <span className={styles.bar} aria-hidden="true">
        <span className={styles.fill} style={{ width: `${String(percent)}%` }} />
      </span>
      <span className={`${styles.figure} facts`}>
        <span>{t("computer.used", { percent })}</span>
        {w.limited ? <span>{t("computer.limited")}</span> : null}
        {resets === undefined ? null : (
          <span>
            {resets < 0
              ? t("computer.resetEarlier")
              : t("computer.resets", { age: spanOf(resets, t) })}
          </span>
        )}
        {accountAgeMs !== null && Math.abs(w.readingAgeMs - accountAgeMs) > OWN_AGE_MS ? (
          <span>{t("computer.read", { age: spanOf(w.readingAgeMs + since, t) })}</span>
        ) : null}
      </span>
    </li>
  );
}

function AccountItem({
  account,
  since,
  current,
}: {
  readonly account: AgentsAccount;
  readonly since: number;
  readonly current: boolean;
}) {
  const t = useT();
  const retry = account.retryInMs === null ? 0 : account.retryInMs - since;
  const notes = [
    account.sameAs === null ? undefined : t("computer.sameAs", { name: account.sameAs }),
    // A check that ran then may have ended since: said only of a current picture.
    account.refreshing && current ? t("computer.refreshing") : undefined,
    account.failed ?? undefined,
    account.failed !== null && retry > 0
      ? t("computer.retry", { age: spanOf(retry, t) })
      : undefined,
    account.unavailable ??
      (account.readingAgeMs === null
        ? t("computer.noReading")
        : t("computer.read", { age: spanOf(account.readingAgeMs + since, t) })),
  ].filter((note) => note !== undefined);
  return (
    <li className={styles.item} data-part="account" data-limited={account.limited || undefined}>
      <div className={styles.top}>
        <span className={`${styles.title} ${styles.account} facts`}>
          <Account of={account} />
          {account.plan === null ? null : <span>{account.plan}</span>}
        </span>
        {account.limited ? <span className={styles.state}>{t("computer.limited")}</span> : null}
      </div>
      <div className={`${styles.meta} facts`}>
        {notes.map((note) => (
          <span key={note}>{note}</span>
        ))}
      </div>
      {account.windows.length === 0 ? null : (
        <ul className={styles.windows}>
          {account.windows.map((w, i) => (
            <WindowLine
              key={`${w.kind}:${w.scope ?? ""}:${String(i)}`}
              window={w}
              since={since}
              accountAgeMs={account.readingAgeMs}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** What TTAM sees, while it is shown, and how much older it is now than when it was sent. */
function useMonitor() {
  const { live } = useContext(Session);
  useEffect(() => live.watchAgents(), [live]);
  const { view, at, current } = useSyncExternalStore(live.agents.subscribe, live.agents.getState);
  const now = useNow();
  const since = Math.max(0, Math.max(now, at) - at) + (view?.picture?.ageMs ?? 0);
  return { view, current, since, space: live.spaceId };
}

/**
 * "On this computer", for the tab's Agents page. `shown`: the sessions the rows above show with
 * their task, which this list leaves out.
 */
export function Computer({ shown }: { readonly shown: ReadonlySet<string> }) {
  const t = useT();
  const { view, current, since, space } = useMonitor();
  const picture = view?.picture ?? null;
  const listed = useMemo(
    () => sessionOrder((picture?.sessions ?? []).filter((s) => !shown.has(s.key))),
    [picture, shown],
  );
  const folders = useMemo(
    () => folderLabels(listed.flatMap((s) => (s.folder === null ? [] : [s.folder]))),
    [listed],
  );
  if (view === undefined) return null;
  const note = noteOf(view, t, "agents");
  if (note !== undefined) {
    return (
      <p className={styles.note} data-part="monitor-note">
        {note}
      </p>
    );
  }
  const status = statusOf(view, current, t, since);
  // A picture that is not current shows muted: what worked then may not work now.
  return (
    <section
      className={styles.part}
      aria-labelledby="computer-heading"
      data-part="computer"
      data-stale={!current || undefined}
    >
      <h2 className={styles.heading} id="computer-heading">
        {t("computer.heading")}
      </h2>
      <p className={styles.line} role="status" data-part="monitor-status">
        {status}
      </p>
      {listed.length === 0 ? null : (
        <ul className={styles.list}>
          {listed.map((session) => (
            <SessionItem
              key={session.key}
              session={session}
              since={since}
              folder={session.folder === null ? undefined : folders.get(session.folder)}
              space={space}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Plan usage: each account's limits, with one line for what is not current or not there, and one
 * when asking the agent apps is off.
 */
export function PlanUsage() {
  const t = useT();
  const { view, current, since } = useMonitor();
  const { askUsage } = useMachine();
  const accounts = view?.picture?.accounts ?? [];
  const note = view === undefined ? undefined : noteOf(view, t, "usage");
  const line =
    view === undefined
      ? t("computer.usageLooking")
      : (note ??
        (!current
          ? statusOf(view, current, t, since)
          : view.picture === null
            ? t("computer.usageLooking")
            : accounts.length === 0 && askUsage
              ? t("computer.usageNone")
              : undefined));
  // A picture that is not current shows muted: what was used then may have changed.
  return (
    <section
      className={`${styles.part} ${styles.usage}`}
      data-part="usage"
      data-stale={!current || undefined}
    >
      {line === undefined ? null : (
        <p className={styles.line} role="status" data-part="usage-status">
          {line}
        </p>
      )}
      {askUsage || note !== undefined ? null : (
        <p className={styles.line} data-part="usage-off">
          {t("computer.usageOff")}
          <>
            {" "}
            <SettingsLink section="apps" setting="ask-usage">
              {t("computer.usageOffLink")}
            </SettingsLink>
          </>
        </p>
      )}
      {accounts.length === 0 ? null : (
        <ul className={styles.list}>
          {accounts.map((account) => (
            <AccountItem key={account.key} account={account} since={since} current={current} />
          ))}
        </ul>
      )}
    </section>
  );
}
