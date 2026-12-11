// The folder's pill, last among the facts of a task and of a project: its icon and the folder here
// (the home as `~`), a folder on another machine, or none. The path shows in full when it fits and is
// cut in its middle when it does not, so its last folder stays in sight. A press opens the folder
// window, where No folder clears a folder of its own; a right click offers Copy path, Open folder and
// No folder, each where it applies. A task's pill shows where the task opens here (its own folder or
// its project's, or the work folder), and after an Open refused on the folder, words after the pill
// are the ways on. A project's pill is folder/ProjectFolder.tsx's, and Settings > Backups has its
// own, from FolderPill.
import { useState, type ReactNode } from "react";
import { Button } from "react-aria-components";
import type { MenuEntry } from "../app/ContextMenu.tsx";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { fullPath, useMachine } from "../app/machine.ts";
import { FolderDialog, refusalText } from "../folder/FolderDialog.tsx";
import folderCss from "../folder/Folder.module.css";
import { useShowFolder } from "../folder/show.ts";
import type { FolderWrites } from "../folder/writes.ts";
import { useT } from "../i18n/intl.tsx";
import { FolderElsewhereIcon, FolderIcon } from "../row/icons.tsx";
import type { FolderRefusal } from "../row/launch.ts";
import type { TaskRow } from "@ttasks/client/store";
import { chipClass, chipTip, useChipMenu } from "./Chip.tsx";
import chipCss from "./Chips.module.css";
import type { Detail } from "./detail.ts";

const chip = classes(chipCss, ["folder", "still", "path", "head", "tail", "quiet"]);
const line = classes(folderCss, ["act"]);

/** Words after a folder's pill: a path not found. */
export const folderQuietClass = chip.quiet;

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
function FolderPath({ path, muted }: { readonly path: string; readonly muted: boolean }) {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
  return (
    <span className={chip.path} data-machine="" data-muted={muted || undefined} dir="ltr">
      <span className={chip.head}>{path.slice(0, cut)}</span>
      <span className={chip.tail}>{path.slice(cut)}</span>
    </span>
  );
}

/**
 * The right click's entries for a folder: Copy path where there is one, Open folder where it is on
 * this machine, and the way back (No folder) where a folder of its own can be cleared.
 */
export function useFolderMenu({
  path,
  onShow,
  onClear,
  clearText,
}: {
  readonly path: string | undefined;
  /** Shows the folder in the file manager: none where it is not here. */
  readonly onShow: (() => void) | undefined;
  readonly onClear: (() => void) | undefined;
  /** The way back's words, where it is not "No folder". */
  readonly clearText?: string;
}): readonly MenuEntry[] {
  const t = useT();
  const say = useToast();
  const { home } = useMachine();
  return [
    ...(path === undefined
      ? []
      : [
          {
            kind: "action",
            id: "copy",
            text: t("place.copy"),
            part: "copy-path",
            run: () => {
              navigator.clipboard.writeText(fullPath(path, home)).then(
                () => {
                  say(t("place.copied"));
                },
                () => {
                  say(t("row.copyFailed"));
                },
              );
            },
          } as const,
        ]),
    ...(onShow === undefined
      ? []
      : [
          {
            kind: "action",
            id: "open",
            text: t("folder.open"),
            part: "show-folder",
            run: onShow,
          } as const,
        ]),
    ...(onClear === undefined
      ? []
      : [
          {
            kind: "action",
            id: "none",
            text: clearText ?? t("folder.noFolder"),
            part: "clear-folder",
            run: onClear,
          } as const,
        ]),
  ];
}

/**
 * A folder's pill: its icon and its path, or words for where it is. A press opens the folder
 * window, where the folder changes here; elsewhere the pill only reads.
 */
export function FolderPill({
  label,
  state,
  icon,
  path,
  muted = false,
  words,
  detail,
  tip,
  onChoose,
  menu,
}: {
  /** What the pill is, where it is not a task's or a project's folder. */
  readonly label?: string | undefined;
  /** Here, missing, elsewhere, none, the work folder, or still being read. */
  readonly state: string;
  readonly icon: ReactNode;
  readonly path?: string | undefined;
  readonly muted?: boolean;
  /** What stands for a folder that is not a path here. */
  readonly words?: string | undefined;
  /** What the folder is, said after the field's name on hover and as the pill's description. */
  readonly detail?: string | undefined;
  /** The whole hover text, where it is a sentence of its own; also the pill's description. */
  readonly tip?: string | undefined;
  /** None where the folder does not change here. */
  readonly onChoose: (() => void) | undefined;
  readonly menu: readonly MenuEntry[];
}) {
  const t = useT();
  const named = label ?? t("folder.label");
  const value = path ?? words ?? "";
  const hover = value === "" ? undefined : (tip ?? chipTip(t, named, value, false, detail));
  const description = detail ?? tip;
  const describe = description === undefined ? {} : { "aria-description": description };
  const context = useChipMenu(named, menu);
  const shows = (
    <>
      {icon}
      {path === undefined ? (
        <span className={chip.quiet} data-machine="" dir="auto">
          {words}
        </span>
      ) : (
        <FolderPath path={path} muted={muted} />
      )}
    </>
  );
  return (
    <>
      {onChoose === undefined ? (
        <span
          ref={context.ref}
          className={`${chipClass.value} ${chip.folder} ${chip.still}`}
          data-part="place"
          data-state={state}
          data-tip={hover}
          {...describe}
          tabIndex={hover === undefined ? undefined : 0}
          {...context.props}
        >
          <span className="visually-hidden">{t("fact.named", { label: named })}</span>
          {shows}
        </span>
      ) : (
        <Button
          ref={context.ref}
          className={`${chipClass.value} ${chip.folder}`}
          data-part="place"
          data-state={state}
          aria-label={t("fact.control", { label: named, value })}
          data-tip={hover}
          {...describe}
          onPress={onChoose}
          {...context.props}
        >
          {shows}
        </Button>
      )}
      {context.menu}
    </>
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
  const show = useShowFolder();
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
  const clear =
    own === undefined || writes === undefined
      ? undefined
      : () => {
          writes.clearTask(task, base).catch((error: unknown) => {
            say(refusalText(error, t("folder.notCleared")));
          });
        };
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
  const elsewhere =
    shown !== undefined
      ? undefined
      : folder !== undefined && "machine" in folder
        ? folder.machine
        : task.place?.state === "elsewhere"
          ? task.place.machine
          : undefined;
  const missing = shown?.words !== undefined;
  const menu = useFolderMenu({
    path: shown?.path,
    onShow:
      folderHere(task, detail, launches) && !missing
        ? () => {
            show(task.id);
          }
        : undefined,
    onClear: clear,
  });
  // No folder for this task here: Open and Run use the space's work folder, on a space that has them.
  if (shown === undefined && elsewhere === undefined && (task.place !== undefined || !launches)) {
    return null;
  }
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
        {...(clear === undefined
          ? {}
          : {
              onClear: async (base: string | undefined) => {
                await writes.clearTask(task, base);
              },
            })}
      />
    ) : null;
  return (
    <>
      {shown !== undefined ? (
        <FolderPill
          state={missing ? "missing" : "here"}
          icon={<FolderIcon />}
          path={shown.path}
          muted={missing}
          onChoose={writes === undefined ? undefined : choose}
          menu={menu}
        />
      ) : elsewhere !== undefined ? (
        <FolderPill
          state="elsewhere"
          icon={<FolderElsewhereIcon />}
          words={t("place.elsewhere", { machine: elsewhere })}
          onChoose={writes === undefined ? undefined : choose}
          menu={menu}
        />
      ) : (
        <FolderPill
          state="work_folder"
          icon={<FolderIcon />}
          words={t("place.workFolder")}
          tip={t("place.workFolderTip")}
          onChoose={writes === undefined ? undefined : choose}
          menu={menu}
        />
      )}
      {missing ? <span className={chip.quiet}>{shown.words}</span> : null}
      {ways}
      {chooser}
    </>
  );
}
