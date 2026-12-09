// What a task's row offers on a right click (app/ContextMenu.tsx), each the action the page has for
// it elsewhere: Open; the status, priority and star; Open in its agent and Copy the prompt, as the
// window's header has them; Copy link; Move to Trash. A finished task offers Reopen in place of its
// facts, and one in the Trash only Open, Restore and Copy link.
import { useContext } from "react";
import type { TaskRow } from "@ttasks/client/store";
import type { MenuEntry } from "../app/ContextMenu.tsx";
import { Session } from "../context.ts";
import { priorityChange, statusChange } from "../edit/change.ts";
import { useEdits } from "../edit/useEdits.ts";
import { useT } from "../i18n/intl.tsx";
import { NONE, priorityFact, statusChoices, statusName } from "../task/Facts.tsx";
import { useCopyLink } from "../task/link.ts";
import type { RowActions } from "./actions.ts";
import { tileClick } from "./launch.ts";
import type { RowModel } from "./model.ts";
import { sayMsg } from "./say.ts";

/** The entries of a task's menu, made when it opens. */
export function useTaskMenu({
  task,
  model,
  actions,
  launches,
  trash,
}: {
  readonly task: TaskRow;
  readonly model: RowModel;
  readonly actions: RowActions;
  /** The space opens tasks in agent apps: the row shows its tile, the window Open and Copy. */
  readonly launches: boolean;
  /** Moves the task to the Trash from its row, as its Delete key does. */
  readonly trash: () => void;
}): () => readonly MenuEntry[] {
  const t = useT();
  const edits = useEdits();
  const copyLink = useCopyLink();
  const { live } = useContext(Session);
  return () => {
    const trashed = task.deleted_at !== undefined;
    const active = task.lifecycle === "active" && !trashed;
    const entries: MenuEntry[] = [
      {
        kind: "action",
        id: "open",
        text: t("menu.open"),
        part: "menu-open",
        run: () => {
          actions.show(task);
        },
      },
      { kind: "line" },
    ];
    if (trashed) {
      entries.push({
        kind: "action",
        id: "restore",
        text: t("fact.restore"),
        part: "menu-restore",
        run: () => {
          edits.restore(task);
        },
      });
    } else if (!active) {
      entries.push({
        kind: "action",
        id: "reopen",
        text: t("fact.reopen"),
        part: "menu-reopen",
        run: () => {
          edits.reopen(task);
        },
      });
    } else {
      const priority = priorityFact(task.priority, t);
      entries.push(
        {
          kind: "choices",
          id: "status",
          text: t("fact.status"),
          part: "menu-status",
          value: task.status,
          shown: task.inbox ? t("status.inbox") : statusName(task.status, t),
          choices: statusChoices(live.getState().scales.statuses, task.status, t),
          choose: (status) => {
            edits.edit(task, statusChange(status));
          },
        },
        {
          kind: "choices",
          id: "priority",
          text: t("fact.priority"),
          part: "menu-priority",
          value: priority.value,
          shown: priority.shown,
          choices: priority.choices,
          choose: (key) => {
            edits.edit(task, priorityChange(key === NONE ? 4 : Number(key)));
          },
        },
        {
          kind: "switch",
          id: "star",
          text: t("row.star"),
          part: "menu-star",
          on: model.starred,
          run: () => {
            actions.star(task, !model.starred);
          },
        },
      );
    }
    if (launches && !trashed) {
      entries.push({ kind: "line" });
      // The row's tile, in words: what a click on it does.
      const { launch } = model;
      const click = tileClick(launch.state);
      if (launch.instance !== undefined && (click === "open" || click === "expand")) {
        const instance = launch.instance;
        entries.push({
          kind: "action",
          id: "agent",
          text: t("row.openIn", { label: instance.label }),
          part: "menu-agent",
          tip: sayMsg(t, launch.tip),
          run: () => {
            if (click === "open") void actions.open(task, instance);
            else actions.show(task);
          },
        });
      }
      entries.push({
        kind: "action",
        id: "copy",
        text: t("menu.copyPrompt"),
        part: "menu-copy",
        run: () => {
          void actions.copy(task);
        },
      });
    }
    entries.push(
      { kind: "line" },
      {
        kind: "action",
        id: "link",
        text: t("window.copyLink"),
        part: "menu-link",
        run: () => {
          copyLink(task);
        },
      },
    );
    if (!trashed) {
      entries.push(
        { kind: "line" },
        { kind: "action", id: "trash", text: t("fact.trash"), part: "menu-trash", run: trash },
      );
    }
    return entries;
  };
}
