// The task's tools in its window's header, before its menu: Open in an agent app with the menu of
// the others beside it, Copy the prompt, and Open the folder in the file manager. Open and Copy
// take the task alone: what the composer holds stays there.
//
// Open is the agent the task last used for it, else the one the space last used here, else the
// first in Settings' order. One picked in the menu opens, and once the service took it, it is the
// button's. While the app runs the task here the button says it opens another session.
import { useContext, useMemo, useState } from "react";
import type { Instance, LastUsed } from "@ttasks/contracts/runs";
import { AppMark } from "../app/AppMark.tsx";
import { classes } from "../app/css.ts";
import { useMachine } from "../app/machine.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { ariaKeys, isMac, keysOf } from "../keys/keymap.ts";
import type { RowActions } from "../row/actions.ts";
import { CopyIcon, FolderOpenIcon } from "../row/icons.tsx";
import {
  agentFor,
  openers,
  tileState,
  type BusyOf,
  type BusyTileState,
  type Cannot,
} from "../row/launch.ts";
import { useServes } from "../store/hooks.ts";
import { openAsked, useUnansweredOpens } from "../views/unanswered.ts";
import { toolClass } from "../window/Window.tsx";
import type { TaskRow } from "@ttasks/client/store";
import { AgentMenu } from "./AgentMenu.tsx";
import css from "./Chips.module.css";

const styles = classes(css, ["open", "openSplit", "openOther", "label"]);

/** Open as the window offers it: the agent it opens in, and how it opens in each. */
export interface Opener {
  /** Every agent that can open the task here, in Settings' order. */
  readonly list: readonly Instance[];
  /** The agent Open opens in; none when no agent can. */
  readonly first: Instance | undefined;
  readonly open: (instance: Instance) => void;
  /** Open in `first`, or say why it does not: the composer's key. */
  readonly openFirst: () => void;
  /** Why `instance` does not open now; undefined when it opens. */
  readonly held: (instance: Instance) => string | undefined;
  /** It opens a second session: the app runs the task here, or that was asked and not answered. */
  readonly another: (instance: Instance) => boolean;
  /** Whether the app opens or runs the task here now. */
  readonly state: (instance: Instance) => BusyTileState;
}

export function useOpener({
  task,
  busy,
  instances,
  last,
  actions,
}: {
  readonly task: TaskRow;
  /** What busies each agent app with the task on this machine. */
  readonly busy: BusyOf | undefined;
  readonly instances: readonly Instance[];
  readonly last: LastUsed;
  readonly actions: RowActions;
}): Opener {
  const t = useT();
  const say = useToast();
  /** The instances whose Open is on its way from here. */
  const [opening, setOpening] = useState<ReadonlySet<string>>(new Set());
  const unanswered = useUnansweredOpens(useContext(Session).live.spaceId ?? "", task.id);
  const list = useMemo(() => openers(instances), [instances]);
  const first = agentFor(list, "open", task, last);

  /**
   * An Open of the task in `instance` that got no answer, here, before a reload or in another tab:
   * whether it asked for a second session. Undefined when there is none.
   */
  const retried = (instance: Instance): boolean | undefined => {
    const asked = unanswered(instance.key);
    if (asked === openAsked(false)) return false;
    if (asked === openAsked(true)) return true;
    return undefined;
  };
  const another = (instance: Instance): boolean =>
    retried(instance) ?? tileState(busy, instance.key) === "running";
  /**
   * Only an Open on its way holds an agent: a click then would return that very launch. A running
   * session does not: the button says it opens another. Nor does a launch on its way when an Open
   * got no answer: pressing again is that Open, which the page asked the person to do.
   */
  const held = (instance: Instance): string | undefined =>
    opening.has(instance.key) ||
    (retried(instance) === undefined && tileState(busy, instance.key) === "opening")
      ? t("composer.opening", { label: instance.label })
      : undefined;
  const open = (instance: Instance) => {
    if (opening.has(instance.key)) return;
    setOpening((known) => new Set(known).add(instance.key));
    void actions.open(task, instance, { another: another(instance) }).then(() => {
      setOpening((known) => {
        const next = new Set(known);
        next.delete(instance.key);
        return next;
      });
    });
  };
  return {
    list,
    first,
    open,
    openFirst: () => {
      if (first === undefined) {
        say(t("composer.noAgent"));
        return;
      }
      const why = held(first);
      if (why === undefined) open(first);
      else say(why);
    },
    held,
    another,
    state: (instance) => tileState(busy, instance.key),
  };
}

export function TaskTools({
  task,
  opener,
  cannot,
  folder,
  actions,
}: {
  readonly task: TaskRow;
  readonly opener: Opener;
  /** Why an instance refused its last Open here, by key. */
  readonly cannot: Cannot;
  /** The task has a folder on this machine, its own, its project's or the work folder. */
  readonly folder: boolean;
  readonly actions: RowActions;
}) {
  const t = useT();
  const { singleKeys } = useMachine();
  const mac = useMemo(isMac, []);
  // A space that cannot open tasks yet offers neither Open nor Copy, and a task in the Trash
  // neither until it is restored.
  const launches = useServes("launch/busy") && task.deleted_at === undefined;
  const { first, list, held, another, open } = opener;
  /** Why `instance` refused its last Open here, as its button and its menu item say it. */
  const refused = (instance: Instance): string | undefined => {
    const why = cannot.get(instance.key);
    return why === undefined ? undefined : t("composer.refused", { why });
  };
  const name = (instance: Instance) =>
    t(another(instance) ? "composer.openAnother" : "row.openIn", { label: instance.label });
  const tip = (instance: Instance) =>
    held(instance) ??
    refused(instance) ??
    t(another(instance) ? "composer.anotherTip" : "composer.openTip", { label: instance.label });
  return (
    <>
      {first === undefined || !launches ? null : (
        <span className={styles.openSplit}>
          <button
            type="button"
            className={styles.open}
            data-part="open"
            data-state={opener.state(first)}
            data-instance={first.key}
            aria-disabled={held(first) !== undefined}
            aria-keyshortcuts={ariaKeys(keysOf("open-first", singleKeys), mac)}
            aria-label={name(first)}
            aria-description={tip(first)}
            data-tip={tip(first)}
            onClick={(event) => {
              // A double click is one Open, even when the first one's answer came in between.
              if (event.detail > 1) return;
              if (held(first) === undefined) open(first);
            }}
            onKeyDown={(event) => {
              // A held Enter repeats the button's click: one press is one Open.
              if (event.key === "Enter" && event.repeat) event.preventDefault();
            }}
          >
            <AppMark target={first.target} app={first.app} />
            {/* Both labels hold the button's width: reading that a session runs never moves the
                tools after it. */}
            <span className={styles.label} aria-hidden="true">
              <span data-off={another(first) || undefined}>
                {t("row.openIn", { label: first.label })}
              </span>
              <span data-off={!another(first) || undefined}>
                {t("composer.openAnother", { label: first.label })}
              </span>
            </span>
          </button>
          <AgentMenu
            part="open-other"
            className={styles.openOther}
            label={t("composer.openOther")}
            list={list}
            current={first}
            name={name}
            held={held}
            refused={refused}
            pick={open}
          />
        </span>
      )}
      {!launches ? null : (
        <button
          type="button"
          className={toolClass}
          data-part="copy"
          aria-label={t("row.copyFor", { title: task.title })}
          aria-description={t("row.copyTip")}
          data-tip={t("row.copyTip")}
          onClick={(event) => {
            void actions.copy(task, event.shiftKey);
          }}
        >
          <CopyIcon />
        </button>
      )}
      {folder ? (
        <button
          type="button"
          className={toolClass}
          data-part="show-folder"
          aria-label={t("place.show")}
          data-tip={t("place.show")}
          onClick={() => {
            actions.folder(task);
          }}
        >
          <FolderOpenIcon />
        </button>
      ) : null}
    </>
  );
}
