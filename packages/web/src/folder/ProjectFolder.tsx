// A project's folder on this machine: the line at the top of its screen, and the chip in its window.
// Each shows the path (the line with the repository a checkout holds), or where else it has one, or
// none, and the ways to set, change or clear it. Both keep their size while the folder is read, so
// nothing below them moves.
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "react-aria-components";
import type { ProjectFolderView } from "../api.ts";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { fullPath, useMachine } from "../app/machine.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { Latest } from "../latest.ts";
import { FolderElsewhereIcon, FolderIcon } from "../row/icons.tsx";
import { useLive, useServes } from "../store/hooks.ts";
import { FolderLead, FolderPath, folderChipClass, folderQuietClass } from "../task/FolderChip.tsx";
import { FolderDialog, refusalText } from "./FolderDialog.tsx";
import css from "./Folder.module.css";
import { useFolderWrites } from "./writes.ts";

const styles = classes(css, ["act", "acts", "icon", "line", "muted", "path", "repo", "words"]);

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
  const elsewhere = view === undefined || view === "failed" ? [] : view.elsewhere;
  return {
    served,
    view,
    here,
    elsewhere,
    choose: () => {
      setChoosing(true);
    },
    clear: () => {
      writes.clearProject(project, base).then(load, (error: unknown) => {
        if (!live.failed(error)) say(refusalText(error, t("folder.notCleared")));
      });
    },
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
      />
    ) : null,
  };
}

/** The line at the top of the project's screen. */
export function ProjectFolder({ project }: { readonly project: string }) {
  const t = useT();
  const say = useToast();
  const { home } = useMachine();
  const { served, view, here, elsewhere, choose, clear, chooser } = useProjectFolder(project);
  // A space that keeps no project folders yet shows no line for one.
  if (!served) return null;
  return (
    <div
      className={styles.line}
      data-part="project-folder"
      data-state={view === undefined ? "reading" : here === undefined ? "none" : here.state}
    >
      <span className={styles.icon} aria-hidden="true">
        {here === undefined && elsewhere.length > 0 ? <FolderElsewhereIcon /> : <FolderIcon />}
      </span>
      {view === undefined ? null : view === "failed" ? (
        <span className={`${styles.words} ${styles.muted}`}>{t("folder.lineFailed")}</span>
      ) : here !== undefined ? (
        <span className={styles.words} title={here.folder}>
          <span
            className={`${styles.path} ${here.state === "missing" ? styles.muted : ""}`}
            data-machine=""
            dir="ltr"
          >
            {here.folder}
          </span>
          {here.repo === undefined ? null : (
            <span className={styles.repo} data-tip={t("place.repoTip")}>
              {t("place.repo", { repo: here.repo })}
            </span>
          )}
          {here.state === "missing" ? (
            <span className={styles.muted}> {t("place.missing")}</span>
          ) : null}
        </span>
      ) : (
        <span
          className={`${styles.words} ${styles.muted}`}
          data-machine={elsewhere.length > 0 ? "" : undefined}
          dir="auto"
        >
          {elsewhere.length > 0
            ? t("folder.onlyElsewhere", { machine: elsewhere.join(", ") })
            : t("folder.noneHere")}
        </span>
      )}
      {view === undefined || view === "failed" ? null : (
        <span className={styles.acts}>
          <Button className={styles.act} onPress={choose}>
            {here === undefined
              ? t(elsewhere.length > 0 ? "folder.chooseHere" : "folder.choose")
              : t("folder.change")}
          </Button>
          {here === undefined ? null : (
            <>
              <Button className={styles.act} onPress={clear}>
                {t("folder.clear")}
              </Button>
              <Button
                className={styles.act}
                onPress={() => {
                  navigator.clipboard.writeText(fullPath(here.folder, home)).then(
                    () => {
                      say(t("place.copied"));
                    },
                    () => {
                      say(t("row.copyFailed"));
                    },
                  );
                }}
              >
                {t("place.copy")}
              </Button>
            </>
          )}
        </span>
      )}
      {chooser}
    </div>
  );
}

/**
 * The chip in the project's window, as a task's: the icon chooses a folder, or none; the path
 * copies. `onHere` hears whether the project has a folder on this machine, for the header's tool
 * that shows it in the file manager.
 */
export function ProjectFolderChip({
  project,
  onHere,
}: {
  readonly project: string;
  readonly onHere: (here: boolean) => void;
}) {
  const t = useT();
  const { served, view, here, elsewhere, choose, clear, chooser } = useProjectFolder(project);
  const shown = here?.state === "here";
  useEffect(() => {
    onHere(shown);
  }, [onHere, shown]);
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
      <span
        className={folderChipClass}
        data-part="place"
        data-state={view === undefined ? "reading" : here === undefined ? "none" : here.state}
      >
        <FolderLead
          icon={
            here === undefined && elsewhere.length > 0 ? <FolderElsewhereIcon /> : <FolderIcon />
          }
          words={
            here !== undefined
              ? "folder.changeProject"
              : elsewhere.length > 0
                ? "folder.chooseHere"
                : "folder.choose"
          }
          onChoose={view === undefined || view === "failed" ? undefined : choose}
          onClear={here === undefined ? undefined : clear}
        />
        {here !== undefined ? (
          <FolderPath path={here.folder} muted={here.state === "missing"} />
        ) : (
          <span
            className={folderQuietClass}
            data-machine={elsewhere.length > 0 ? "" : undefined}
            dir="auto"
          >
            {words}
          </span>
        )}
      </span>
      {here?.state === "missing" ? (
        <span className={folderQuietClass}>{t("place.missing")}</span>
      ) : null}
      {chooser}
    </>
  );
}
