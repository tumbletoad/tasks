// The folder's chip, last among the task's facts: its icon and where the task opens here (its own
// folder or its project's, the home as `~`), a folder on another machine, or the work folder. The
// path shows in full when it fits and is cut in its middle when it does not, so its last folder
// stays in sight. A click on the path copies it in full, from the root; a drag over it selects part
// of it. The icon
// chooses another folder for the task, or none. After an Open refused on the folder, words after
// the chip are the ways on.
import { useState, type MouseEvent, type ReactNode } from "react";
import { Button, Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { fullPath, useMachine } from "../app/machine.ts";
import { FolderDialog, refusalText } from "../folder/FolderDialog.tsx";
import folderCss from "../folder/Folder.module.css";
import type { FolderWrites } from "../folder/writes.ts";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { FolderElsewhereIcon, FolderIcon } from "../row/icons.tsx";
import type { FolderRefusal } from "../row/launch.ts";
import { surfaceMotion } from "../theme/motion.ts";
import type { TaskRow } from "@ttasks/client/store";
import chipCss from "./Chips.module.css";
import type { Detail } from "./detail.ts";

const chip = classes(chipCss, [
  "folder",
  "value",
  "folderIcon",
  "path",
  "head",
  "tail",
  "quiet",
  "menu",
  "item",
]);
const line = classes(folderCss, ["act"]);

/**
 * Whether the task has a folder on this machine to show in the file manager: a path, or the work
 * folder of a space that opens tasks.
 */
export function folderHere(task: TaskRow, detail: Detail | undefined, launches: boolean): boolean {
  if (detail !== undefined) {
    const folder = detail.task.folder;
    if (folder !== undefined) return "path" in folder;
    return task.place === undefined && launches;
  }
  // Before the detail comes the row's place says the same, so the window's tools do not move.
  return task.place === undefined ? launches : task.place.state !== "elsewhere";
}

/** The path in two parts, so a cut falls in its middle: the folders above, then the last one. */
function Path({ path, muted }: { readonly path: string; readonly muted: boolean }) {
  const t = useT();
  const say = useToast();
  const { home } = useMachine();
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
  const copy = () => {
    navigator.clipboard.writeText(fullPath(path, home)).then(
      () => {
        say(t("place.copied"));
      },
      () => {
        say(t("row.copyFailed"));
      },
    );
  };
  return (
    <span
      className={chip.path}
      role="button"
      tabIndex={0}
      data-part="copy-path"
      data-machine=""
      data-muted={muted || undefined}
      dir="ltr"
      aria-description={t("place.copyFull")}
      data-tip={t("place.copyFull")}
      onClick={(event: MouseEvent) => {
        // A drag that selected part of the path is a selection, not a click.
        if (!(window.getSelection()?.isCollapsed ?? true)) return;
        event.preventDefault();
        copy();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        copy();
      }}
    >
      <span className={chip.head}>{path.slice(0, cut)}</span>
      <span className={chip.tail}>{path.slice(cut)}</span>
    </span>
  );
}

export function FolderChip({
  task,
  detail,
  base,
  refused,
  launches,
  writes,
}: {
  readonly task: TaskRow;
  readonly detail: Detail;
  /** Where the feed was when `detail` was read: a folder it shows is changed or cleared from it. */
  readonly base: string | undefined;
  /** An Open refused on the folder since the detail was read: what it found is the newer word. */
  readonly refused: FolderRefusal | undefined;
  /** The space opens tasks: a task without a folder opens in its work folder. */
  readonly launches: boolean;
  /** How the folder changes: none in a window that only reads. */
  readonly writes: FolderWrites | undefined;
}) {
  const t = useT();
  const say = useToast();
  const [choosing, setChoosing] = useState(false);
  // The toast's "Choose another folder" opens the chooser, once for each time it is asked.
  const [asked, setAsked] = useState<FolderRefusal>();
  if (refused?.choose === true && asked !== refused) {
    setAsked(refused);
    setChoosing(true);
  }
  const folder = detail.task.folder;
  const own = folder !== undefined && "path" in folder && folder.of === "task" ? folder : undefined;
  const marker = refused?.anyway;
  const choose = () => {
    setChoosing(true);
  };
  const clear = () => {
    writes?.clearTask(task, base).catch((error: unknown) => {
      say(refusalText(error, t("folder.notCleared")));
    });
  };
  /**
   * The chip's icon: where the task changes, it chooses the folder, and a folder of the task's own
   * offers none too.
   */
  const lead = (icon: ReactNode, words: MessageId) => {
    if (writes === undefined) {
      return (
        <span className={chip.folderIcon} aria-hidden="true">
          {icon}
        </span>
      );
    }
    if (own === undefined) {
      return (
        <button
          type="button"
          className={chip.folderIcon}
          data-part="choose-folder"
          aria-label={t(words)}
          data-tip={t(words)}
          onClick={choose}
        >
          {icon}
        </button>
      );
    }
    return (
      <MenuTrigger>
        <Button
          className={chip.folderIcon}
          data-part="choose-folder"
          aria-label={t("folder.changeOwn")}
          data-tip={t("folder.changeOwn")}
        >
          {icon}
        </Button>
        <Popover ref={surfaceMotion} className={chip.menu} placement="bottom start" offset={4}>
          <Menu
            aria-label={t("folder.changeOwn")}
            onAction={(key) => {
              if (key === "choose") choose();
              else clear();
            }}
          >
            <MenuItem id="choose" className={chip.item} data-part="choose-another">
              {t("folder.chooseAnother")}
            </MenuItem>
            <MenuItem id="none" className={chip.item} data-part="clear-folder">
              {t("folder.noFolder")}
            </MenuItem>
          </Menu>
        </Popover>
      </MenuTrigger>
    );
  };
  const ways =
    writes === undefined || refused === undefined ? null : (
      <>
        {marker === undefined ? null : (
          <Button className={line.act} onPress={marker}>
            {t("row.openAnyway")}
          </Button>
        )}
        <Button className={line.act} onPress={choose}>
          {t("row.chooseFolder")}
        </Button>
      </>
    );
  const chooser =
    choosing && writes !== undefined ? (
      <FolderDialog
        title={t("folder.forTask", { ref: task.ref })}
        {...(folder !== undefined &&
        "path" in folder &&
        folder.of === "project" &&
        refused === undefined
          ? { lead: t("folder.taskLead") }
          : {})}
        start={own?.path ?? ""}
        base={base}
        onClose={() => {
          setChoosing(false);
        }}
        onChoose={async (chosen, base) => {
          await writes.setTask(task, chosen, base);
        }}
      />
    ) : null;
  const shown =
    refused?.folder !== undefined
      ? {
          path: refused.folder,
          // A marker's question is the toast's to word: the folder itself is there.
          words: marker === undefined ? t("place.refused", { reason: refused.reason }) : undefined,
        }
      : folder !== undefined && "path" in folder
        ? { path: folder.path, words: folder.missing === true ? t("place.missing") : undefined }
        : undefined;
  if (shown !== undefined) {
    const missing = shown.words !== undefined;
    return (
      <>
        <span
          className={`${chip.folder} ${chip.value}`}
          data-part="place"
          data-state={missing ? "missing" : "here"}
        >
          {lead(<FolderIcon />, own === undefined ? "folder.chooseOwn" : "folder.changeOwn")}
          <Path path={shown.path} muted={missing} />
        </span>
        {missing ? <span className={chip.quiet}>{shown.words}</span> : null}
        {ways}
        {chooser}
      </>
    );
  }
  const elsewhere =
    folder !== undefined && "machine" in folder
      ? folder.machine
      : task.place?.state === "elsewhere"
        ? task.place.machine
        : undefined;
  if (elsewhere !== undefined) {
    return (
      <>
        <span className={`${chip.folder} ${chip.value}`} data-part="place" data-state="elsewhere">
          {lead(<FolderElsewhereIcon />, "folder.chooseHere")}
          <span className={chip.quiet} data-machine="" dir="auto">
            {t("place.elsewhere", { machine: elsewhere })}
          </span>
        </span>
        {ways}
        {chooser}
      </>
    );
  }
  // No folder for this task here: Open and Run use the space's work folder, on a space that has them.
  if (task.place !== undefined || !launches) return null;
  return (
    <>
      <span className={`${chip.folder} ${chip.value}`} data-part="place" data-state="work_folder">
        {lead(<FolderIcon />, "folder.choose")}
        <span className={chip.quiet} data-tip={t("place.workFolderTip")}>
          {t("place.workFolder")}
        </span>
      </span>
      {ways}
      {chooser}
    </>
  );
}
