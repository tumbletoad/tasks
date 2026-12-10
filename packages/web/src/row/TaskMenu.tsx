// What a task's row offers on a right click (app/ContextMenu.tsx), each the action the page has for
// it elsewhere: Open, and Open in the side panel; the status, priority and star; Open in its agent and Copy the prompt, the
// window's header's own (Shift copies the context pack); Copy link; Move to Trash. A finished task
// offers Reopen in place of its facts, and one in the Trash only Open, Restore and Copy link.
import { useContext, type ComponentProps, type RefObject } from "react";
import type { Instance, LastUsed } from "@ttasks/contracts/runs";
import type { TaskRow } from "@ttasks/client/store";
import { ContextMenu, type MenuEntry } from "../app/ContextMenu.tsx";
import { Session } from "../context.ts";
import { priorityChange, statusChange } from "../edit/change.ts";
import { useEdits } from "../edit/useEdits.ts";
import { useT } from "../i18n/intl.tsx";
import { usePanel } from "../panel/context.ts";
import { NONE, priorityFact, statusChoices, statusName } from "../task/Facts.tsx";
import { useCopyLink } from "../task/link.ts";
import { useOpener } from "../task/TaskTools.tsx";
import { useServes } from "../store/hooks.ts";
import type { RowActions } from "./actions.ts";
import type { BusyOf } from "./launch.ts";

/** A task's menu, while it is open. */
export function TaskMenu({
  at,
  home,
  task,
  starred,
  actions,
  busy,
  instances,
  last,
  trash,
  onClose,
}: {
  readonly at: ComponentProps<typeof ContextMenu>["at"];
  readonly home: RefObject<HTMLElement | null>;
  readonly task: TaskRow;
  readonly starred: boolean;
  readonly actions: RowActions;
  readonly busy: BusyOf | undefined;
  readonly instances: readonly Instance[];
  readonly last: LastUsed;
  /** Moves the task to the Trash from its row, as its Delete key does. */
  readonly trash: () => void;
  readonly onClose: () => void;
}) {
  const t = useT();
  const edits = useEdits();
  const copyLink = useCopyLink();
  const { live } = useContext(Session);
  // Open and Copy as the window's header offers them, in a space that opens tasks in agent apps.
  const opener = useOpener({ task, busy, instances, last, actions });
  const launches = useServes("launch/busy");
  const panel = usePanel();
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
    ...(panel === undefined
      ? []
      : [
          {
            kind: "action",
            id: "panel",
            text: t("panel.dock"),
            part: "menu-panel",
            run: () => {
              actions.show(task, "panel");
            },
          } satisfies MenuEntry,
        ]),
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
        value: task.inbox ? undefined : task.status,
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
        on: starred,
        run: () => {
          actions.star(task, !starred);
        },
      },
    );
  }
  if (launches && !trashed) {
    entries.push({ kind: "line" });
    if (opener.first !== undefined) {
      entries.push({
        kind: "action",
        id: "agent",
        text: opener.name(opener.first),
        part: "menu-agent",
        run: opener.openFirst,
      });
    }
    entries.push({
      kind: "action",
      id: "copy",
      text: t("menu.copyPrompt"),
      part: "menu-copy",
      tip: t("row.copyTip"),
      run: (shift) => {
        void actions.copy(task, shift);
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
  return <ContextMenu at={at} home={home} label={task.title} entries={entries} onClose={onClose} />;
}
