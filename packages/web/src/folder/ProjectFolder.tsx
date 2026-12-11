// A project's folder on this machine, as a pill on its screen and in its window: the path (its hover
// text names the repository a checkout holds), or where else it has one, or none. The pill keeps its
// size while the folder is read, so nothing beside it moves.
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { ProjectFolderView } from "../api.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { Latest } from "../latest.ts";
import { FolderElsewhereIcon, FolderIcon } from "../row/icons.tsx";
import { useLive, useServes } from "../store/hooks.ts";
import { FolderPill, folderQuietClass, useFolderMenu } from "../task/FolderChip.tsx";
import { FolderDialog, refusalText } from "./FolderDialog.tsx";
import { useShowFolder } from "./show.ts";
import { useFolderWrites } from "./writes.ts";

/** What the page knows of a project's folder, and the ways to change it. */
interface ProjectFolderState {
  /** The space keeps project folders: without, nothing shows. */
  readonly served: boolean;
  /** None while it is read. */
  readonly view: ProjectFolderView | "failed" | undefined;
  readonly here: ProjectFolderView["here"];
  /** The other machines with a folder for it. */
  readonly elsewhere: readonly string[];
  readonly choose: () => void;
  readonly clear: () => void;
  /** The chooser, while it is open. */
  readonly chooser: ReactNode;
}

/**
 * The project's folder, read again whenever a folder changes anywhere (here, by an agent, by an
 * undo), and its Change and Clear, sent with the base the folder shown was read at, so a folder set
 * elsewhere since, still on its way here, is not replaced unseen.
 */
function useProjectFolder(project: string): ProjectFolderState {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const writes = useFolderWrites();
  const name = useLive().nodes.get(project)?.title ?? "";
  const served = useServes("machine/project_folder");
  const [view, setView] = useState<ProjectFolderView | "failed">();
  const [choosing, setChoosing] = useState(false);
  const [base, setBase] = useState<string>();
  const reads = useRef(new Latest());

  const load = useCallback(() => {
    const newest = reads.current.begin(project);
    const at = live.store.asOf;
    api.projectFolder(project).then(
      (found) => {
        if (!newest()) return;
        setView(found);
        setBase(at);
      },
      (error: unknown) => {
        if (!live.failed(error) && newest()) setView("failed");
      },
    );
  }, [api, live, project]);

  useEffect(() => {
    setView(undefined);
    load();
  }, [load]);

  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        if (reset || changes.some((c) => c.type === "folder" || c.id === project)) load();
      }),
    [live, load, project],
  );

  const here = view === undefined || view === "failed" ? undefined : view.here;
  const clear = () => {
    writes.clearProject(project, base).then(load, (error: unknown) => {
      if (!live.failed(error)) say(refusalText(error, t("folder.notCleared")));
    });
  };
  const elsewhere = view === undefined || view === "failed" ? [] : view.elsewhere;
  return {
    served,
    view,
    here,
    elsewhere,
    choose: () => {
      setChoosing(true);
    },
    clear,
    chooser: choosing ? (
      <FolderDialog
        title={t("folder.forProject", { project: name })}
        {...(here === undefined && elsewhere.length > 0
          ? { lead: t("folder.elsewhereLead", { machine: elsewhere.join(", ") }) }
          : here === undefined
            ? {}
            : { lead: t("folder.moveLead") })}
        start={here?.folder ?? ""}
        base={base}
        owner={project}
        onClose={() => {
          setChoosing(false);
        }}
        onChoose={async (folder, base, told) => {
          await writes.setProject(project, folder, base, told);
          load();
        }}
        {...(here === undefined
          ? {}
          : {
              onClear: async (base: string | undefined) => {
                await writes.clearProject(project, base);
                load();
              },
            })}
      />
    ) : null,
  };
}

/**
 * The project's folder pill, on its screen and in its window, as a task's: a press opens the folder
 * window, a right click offers Copy path, Open folder and No folder. `onHere` hears whether the
 * project has a folder on this machine, for the window's header tool that shows it in the file
 * manager.
 */
export function ProjectFolderChip({
  project,
  onHere,
}: {
  readonly project: string;
  readonly onHere?: (here: boolean) => void;
}) {
  const t = useT();
  const { served, view, here, elsewhere, choose, clear, chooser } = useProjectFolder(project);
  const shown = here?.state === "here";
  useEffect(() => {
    onHere?.(shown);
  }, [onHere, shown]);
  const show = useShowFolder();
  const menu = useFolderMenu({
    path: here?.folder,
    onShow: shown
      ? () => {
          show(project);
        }
      : undefined,
    onClear: here === undefined ? undefined : clear,
  });
  // A space that keeps no project folders yet shows no pill for one.
  if (!served) return null;
  const words =
    view === undefined
      ? undefined
      : view === "failed"
        ? t("folder.lineFailed")
        : elsewhere.length > 0
          ? t("place.elsewhere", { machine: elsewhere.join(", ") })
          : t("folder.noneHere");
  return (
    <>
      <FolderPill
        state={view === undefined ? "reading" : here === undefined ? "none" : here.state}
        icon={here === undefined && elsewhere.length > 0 ? <FolderElsewhereIcon /> : <FolderIcon />}
        path={here?.folder}
        muted={here?.state === "missing"}
        words={words}
        detail={
          here?.repo === undefined
            ? undefined
            : t("place.inRepo", { folder: here.folder, repo: here.repo })
        }
        onChoose={view === undefined || view === "failed" ? undefined : choose}
        menu={menu}
      />
      {here?.state === "missing" ? (
        <span className={folderQuietClass}>{t("place.missing")}</span>
      ) : null}
      {chooser}
    </>
  );
}
