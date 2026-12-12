// Settings > Backups: the backups folder, a space's own folder, Back up now for a space that is
// open, every backup TTasks finds and deleting them. The folders come from the settings alone and show at once, each as a folder's
// pill; each folder's backups show as that folder answers, and one that has not answered yet says
// so while the page stays in use. A change of folder is proved by a backup into it before it is
// kept, and says where the earlier backups stay. A delete says exactly what goes and that it does
// not come back.
import type {
  BackupRow,
  BackupsChanged,
  BackupsRead,
  BackupsSpace,
  BackupsView,
} from "@ttasks/contracts/backups";
import { formatInstant, formatWhen } from "@ttasks/client/today";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button,
  CheckboxButton,
  CheckboxField,
  Dialog,
  Heading,
  Modal,
  ModalOverlay,
} from "react-aria-components";
import { Refused } from "../api.ts";
import { FolderDialog } from "../folder/FolderDialog.tsx";
import { useList, useT, type Translate } from "../i18n/intl.tsx";
import { FolderIcon } from "../row/icons.tsx";
import { useClock } from "../row/useClock.ts";
import { FolderPill, useFolderMenu } from "../task/FolderChip.tsx";
import taskCss from "../task/Task.module.css";
import { dimMotion } from "../theme/motion.ts";
import { classes } from "./css.ts";
import { withFolders } from "./folders.tsx";
import { useToast } from "./frame.ts";
import { CheckIcon, ViewIcon } from "./Icons.tsx";
import { useMachine } from "./machine.ts";
import {
  deletionOf,
  groupsOf,
  leftBehind,
  sizeText,
  unreadOf,
  type Deletion,
  type Group,
  type GroupFolder,
} from "./backups.ts";
import { useBackUpNow } from "./backup-now.ts";
import css from "./Backups.module.css";
import settingsCss from "./Settings.module.css";
import setupCss from "./Setup.module.css";

const styles = classes(css, [
  "lead",
  "bar",
  "box",
  "check",
  "folder",
  "group",
  "groups",
  "head",
  "heading",
  "kind",
  "list",
  "made",
  "said",
  "path",
  "quiet",
  "row",
  "size",
  "state",
  "checked",
  "sub",
  "tools",
  "total",
]);
const settings = classes(settingsCss, [
  "section",
  "setting",
  "label",
  "description",
  "status",
  "button",
  "pill",
]);
const sheet = classes(setupCss, [
  "overlay",
  "modal",
  "dialog",
  "title",
  "lead",
  "note",
  "actions",
  "secondary",
  "remove",
]);
const row = classes(taskCss, ["act"]);

/** The service's sentence for a refusal, as the folder window says it. */
const said = (error: unknown): Error & { code: string } =>
  Object.assign(new Error(error instanceof Refused && error.said !== undefined ? error.said : ""), {
    code: error instanceof Refused ? error.code : "failed",
  });

const KINDS = {
  daily: "backups.daily",
  manual: "backups.manual",
  "pre-migrate": "backups.preMigrate",
  "pre-claim": "backups.preClaim",
} as const;

/** What a person chose to delete: backups by their IDs, and the folder whose attached files go. */
interface Asked {
  readonly ids: ReadonlySet<string>;
  readonly files?: { readonly folder: GroupFolder; readonly space: string };
}

/** How a folder that has not given its backups says so; none once it has. */
function stateWords(t: Translate, folder: GroupFolder): string | undefined {
  if (folder.state === "reading") return t("backups.looking");
  if (folder.state === "away") return t("backups.away");
  if (folder.state === "unreadable") return t("backups.unreadable");
  return folder.backups.length === 0 ? t("backups.none") : undefined;
}

export function Backups() {
  const t = useT();
  const say = useToast();
  const { api } = useMachine();
  const [view, setView] = useState<BackupsView>();
  const [reads, setReads] = useState<ReadonlyMap<string, BackupsRead>>(new Map());
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [choosing, setChoosing] = useState<{ readonly space?: BackupsSpace }>();
  const [changed, setChanged] = useState<string>();
  const [asked, setAsked] = useState<Asked>();

  /**
   * The folders, then each folder's backups as it answers; a refresh keeps what it showed. Settles
   * once every folder answered, and never fails.
   */
  const load = useCallback(
    async (next?: BackupsView): Promise<void> => {
      if (api === undefined) return;
      const reading = async (v: BackupsView) => {
        setView(v);
        await Promise.all(
          v.folders.map((f) =>
            api.backupsRead(f.key).then(
              (read) => {
                setReads((m) => new Map(m).set(f.key, read));
              },
              () => {
                setReads((m) => new Map(m).set(f.key, { key: f.key, state: "unreadable" }));
              },
            ),
          ),
        );
      };
      if (next !== undefined) await reading(next);
      else {
        await api.backups().then(reading, () => {
          setFailed(true);
        });
      }
    },
    [api],
  );
  // A backup another tab made makes no change the feed carries: the list is read again on coming back.
  useEffect(() => {
    void load();
    const visible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      document.removeEventListener("visibilitychange", visible);
    };
  }, [load]);

  const groups = useMemo(() => (view === undefined ? [] : groupsOf(view, reads)), [view, reads]);

  if (api === undefined || view === undefined) {
    return failed ? <p className={settings.description}>{t("backups.failed")}</p> : null;
  }

  const afterChange = (done: BackupsChanged, space: BackupsSpace | undefined) => {
    void load(done.view);
    const now = done.view;
    const where =
      (space === undefined ? now.chosen : now.spaces.find((s) => s.id === space.id)?.folder) ??
      now.chosen ??
      now.own;
    setChanged(
      [
        space === undefined
          ? t("backups.changed", { folder: where })
          : t("backups.changedOf", { name: space.name ?? space.id, folder: where }),
        done.earlier === undefined
          ? ""
          : t(done.earlier.listed ? "backups.earlierListed" : "backups.earlierUnlisted", {
              folder: done.earlier.path,
            }),
        done.missing === undefined ? "" : t("backups.missing", { files: done.missing.join(", ") }),
      ]
        .filter((s) => s !== "")
        .join(" "),
    );
  };

  const change = async (folder: string | null, space?: BackupsSpace) => {
    try {
      afterChange(await api.backupsFolder(folder, space?.id), space);
    } catch (error) {
      throw said(error);
    }
  };
  /** The way back from a folder of the person's choosing, from a pill's menu. */
  const clear = (space?: BackupsSpace) => {
    change(null, space).catch((error: unknown) => {
      say(error instanceof Error && error.message !== "" ? error.message : t("folder.notCleared"));
    });
  };

  const remove = (what: Asked) => {
    const ids = [...what.ids];
    const files = what.files;
    api
      .backupsDelete(ids, files === undefined ? undefined : `${files.folder.key}/${files.space}`)
      .then(
        (done) => {
          setChosen(new Set());
          say(
            [
              t("backups.deleted", { count: done.removed, size: sizeText(done.freed) }),
              done.kept.length === 0 ? "" : t("backups.kept", { count: done.kept.length }),
              files === undefined || done.files === true ? "" : t("backups.filesStayed"),
            ]
              .filter((s) => s !== "")
              .join(" "),
          );
          void load();
        },
        (error: unknown) => {
          say(
            error instanceof Refused && error.said !== undefined
              ? error.said
              : t("backups.notDeleted"),
          );
          void load();
        },
      );
  };

  const toggle = (id: string, on: boolean) => {
    setChosen((now) => {
      const next = new Set(now);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const choice = deletionOf(groups, chosen, undefined);
  const show = (key: string) => {
    api.backupsShow(key).catch((error: unknown) => {
      say(
        error instanceof Refused && error.said !== undefined ? error.said : t("backups.notShown"),
      );
    });
  };
  const defaultPath = view.chosen ?? view.own;

  return (
    <section className={settings.section} data-part="backups">
      <p className={`${settings.description} ${styles.lead}`}>{t("backups.lead")}</p>
      <div className={settings.setting} data-setting="folder">
        <span className={settings.label}>{t("backups.folder")}</span>
        <div className={settings.pill}>
          <BackupsPill
            label={t("backups.folder")}
            path={defaultPath}
            folder={view.key}
            state={reads.get(view.key)?.state}
            onChoose={() => {
              setChoosing({});
            }}
            onShow={show}
            {...(view.chosen === undefined
              ? {}
              : {
                  onClear: () => {
                    clear();
                  },
                  clearText: t("backups.useOwn"),
                })}
          />
        </div>
        {changed === undefined ? null : (
          <p className={settings.status} role="status" data-machine="">
            {changed}
          </p>
        )}
      </div>
      <div className={settings.setting} data-setting="found">
        {/* Always there, so the list stays where it is when the first backup is ticked. */}
        <div className={styles.bar} data-part="chosen">
          {chosen.size === 0 ? (
            <span className={settings.label}>{t("backups.found")}</span>
          ) : (
            <>
              <span>
                {t("backups.chosen", { count: choice.count, size: sizeText(choice.size) })}
              </span>
              <Button
                className={settings.button}
                onPress={() => {
                  setAsked({ ids: chosen });
                }}
              >
                {t("backups.delete")}
              </Button>
              <Button
                className={settings.button}
                onPress={() => {
                  setChosen(new Set());
                }}
              >
                {t("backups.clear")}
              </Button>
            </>
          )}
        </div>
        {/* The lists come in together: a list drawn as its folder answers would push down those
            under it while the person reads or aims at them. */}
        {!view.folders.every((f) => reads.has(f.key)) ? (
          <p className={styles.quiet}>{t("backups.looking")}</p>
        ) : groups.length === 0 ? (
          <p className={settings.description}>{t("backups.empty")}</p>
        ) : (
          <div className={styles.groups} data-choosing={chosen.size > 0 || undefined}>
            {groups.map((group) => {
              const space = view.spaces.find((v) => v.id === group.id);
              return (
                <SpaceBackups
                  key={group.id}
                  group={group}
                  space={space}
                  defaultPath={defaultPath}
                  onChoose={() => {
                    if (space !== undefined) setChoosing({ space });
                  }}
                  onShow={show}
                  onClear={() => {
                    clear(space);
                  }}
                  chosen={chosen}
                  onToggle={toggle}
                  onDeleteAll={(folder) => {
                    setAsked({
                      ids: new Set(folder.backups.map((b) => b.id)),
                      files: { folder, space: group.id },
                    });
                  }}
                  onMade={load}
                />
              );
            })}
          </div>
        )}
      </div>
      {choosing === undefined ? null : (
        <FolderDialog
          title={
            choosing.space === undefined
              ? t("backups.folder")
              : t("backups.folderOf", { name: choosing.space.name ?? choosing.space.id })
          }
          lead={t("backups.chooseLead")}
          start={(choosing.space === undefined ? view.chosen : choosing.space.folder) ?? ""}
          onClose={() => {
            setChoosing(undefined);
          }}
          onChoose={(folder) => change(folder, choosing.space)}
          {...((choosing.space === undefined ? view.chosen : choosing.space.folder) === undefined
            ? {}
            : {
                onClear: () => change(null, choosing.space),
                clearText: t(
                  choosing.space === undefined ? "backups.useOwn" : "backups.useDefault",
                ),
              })}
        />
      )}
      {asked === undefined ? null : (
        <DeleteDialog
          deletion={deletionOf(groups, asked.ids, asked.files?.folder, unreadOf(view, reads))}
          files={asked.files?.folder}
          onClose={(confirmed) => {
            setAsked(undefined);
            if (confirmed) remove(asked);
          }}
        />
      )}
    </section>
  );
}

/**
 * A backups folder's pill, as a task's folder is shown: a press opens the folder window, a right
 * click offers Copy path, Open folder and the way back. Quiet, reading "Backups folder", for a
 * space that follows the backups folder.
 */
function BackupsPill({
  label,
  path,
  follows = false,
  folder,
  state,
  onChoose,
  onShow,
  onClear,
  clearText,
}: {
  readonly label: string;
  readonly path: string;
  readonly follows?: boolean;
  /** The folder's key in the list, which Open folder names. */
  readonly folder: string | undefined;
  readonly state: string | undefined;
  readonly onChoose: (() => void) | undefined;
  readonly onShow: (key: string) => void;
  readonly onClear?: () => void;
  readonly clearText?: string;
}) {
  const t = useT();
  const away = state === "away" || state === "unreadable";
  const menu = useFolderMenu({
    path,
    onShow:
      folder === undefined || away
        ? undefined
        : () => {
            onShow(folder);
          },
    onClear,
    ...(clearText === undefined ? {} : { clearText }),
  });
  return (
    <FolderPill
      label={label}
      state={away ? "missing" : "here"}
      icon={<FolderIcon />}
      {...(follows
        ? { words: t("backups.folder"), tip: t("backups.followsTip", { folder: path }) }
        : { path, muted: away })}
      onChoose={onChoose}
      menu={menu}
    />
  );
}

/**
 * A space's backups: its name, the room they take and its folder's pill on one line, then the
 * backups in that folder, newest first; then each other folder that holds some, under its path.
 */
function SpaceBackups({
  group,
  space,
  defaultPath,
  onChoose,
  onShow,
  onClear,
  chosen,
  onToggle,
  onDeleteAll,
  onMade,
}: {
  readonly group: Group;
  /** The space on this computer, whose folder changes here; none for a removed space. */
  readonly space: BackupsSpace | undefined;
  readonly defaultPath: string;
  readonly onChoose: () => void;
  readonly onShow: (key: string) => void;
  readonly onClear: () => void;
  readonly chosen: ReadonlySet<string>;
  readonly onToggle: (id: string, on: boolean) => void;
  readonly onDeleteAll: (folder: GroupFolder) => void;
  /** A backup was made: the list reads again, and settles once it shows it. */
  readonly onMade: () => Promise<void>;
}) {
  const t = useT();
  const now = useBackUpNow(group.id, () => onMade());
  const total = group.folders.reduce(
    (sum, f) => sum + f.filesSize + f.backups.reduce((s, b) => s + b.size, 0),
    0,
  );
  const name =
    group.name === undefined
      ? t("backups.removedId", { id: group.id })
      : group.listed
        ? group.name
        : t("backups.removed", { name: group.name });
  const current = space === undefined ? undefined : group.folders.find((f) => f.current);
  const words = current === undefined ? undefined : stateWords(t, current);
  return (
    <section className={styles.group} data-part="space-backups" aria-label={name}>
      <div className={styles.head}>
        <h3 className={styles.heading}>
          {name}
          {total === 0 ? null : <span className={styles.total}>{sizeText(total)}</span>}
        </h3>
        {space === undefined ? null : (
          <div className={styles.tools}>
            {space.open === true ? (
              <Button
                className={settings.button}
                data-part="backup-now"
                aria-label={now.working ? t("backups.making") : t("backups.nowOf", { name })}
                isDisabled={now.working}
                onPress={now.start}
              >
                {now.working ? t("backups.making") : t("backups.now")}
              </Button>
            ) : null}
            <div className={settings.pill}>
              <BackupsPill
                label={t("backups.folderOf", { name })}
                path={space.folder ?? defaultPath}
                follows={space.folder === undefined}
                folder={current?.key}
                state={current?.state}
                onChoose={onChoose}
                onShow={onShow}
                {...(space.folder === undefined
                  ? {}
                  : { onClear, clearText: t("backups.useDefault") })}
              />
            </div>
          </div>
        )}
      </div>
      {now.said === undefined ? null : (
        <p className={styles.said} role="alert" data-part="backup-said" dir="auto">
          {withFolders(now.said)}
        </p>
      )}
      {words === undefined ? null : <p className={styles.quiet}>{words}</p>}
      {group.folders.map((folder) => (
        <div key={folder.key} className={styles.folder} data-state={folder.state}>
          {folder === current ? null : (
            <FolderHead
              folder={folder}
              onDeleteAll={
                leftBehind(folder)
                  ? () => {
                      onDeleteAll(folder);
                    }
                  : undefined
              }
            />
          )}
          {folder.backups.length === 0 ? null : (
            <ul className={styles.list}>
              {folder.backups.map((b) => (
                <BackupLine
                  key={b.id}
                  backup={b}
                  checked={b.created_at === group.checked}
                  chosen={chosen.has(b.id)}
                  onToggle={(on) => {
                    onToggle(b.id, on);
                  }}
                />
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  );
}

/** Another folder of a space's backups: its path, what is known of it, and Delete all at its end. */
function FolderHead({
  folder,
  onDeleteAll,
}: {
  readonly folder: GroupFolder;
  readonly onDeleteAll: (() => void) | undefined;
}) {
  const t = useT();
  const words = stateWords(t, folder);
  return (
    <div className={styles.sub}>
      <span className={styles.path} data-machine="" dir="ltr">
        {folder.path}
      </span>
      {words === undefined ? null : <span className={styles.quiet}>{words}</span>}
      {onDeleteAll === undefined ? null : (
        <Button
          className={row.act}
          data-part="delete-all"
          aria-label={t("backups.deleteAllIn", { folder: folder.path })}
          data-tip={t("backups.deleteAll")}
          onPress={onDeleteAll}
        >
          <ViewIcon view="trash" />
        </Button>
      )}
    </div>
  );
}

/**
 * A backup: when it was made, its kind and size. "Incomplete" where its files are not whole; only
 * the one upkeep's trial restore last checked says so: a whole backup is not yet one that restores.
 * Its box shows under the pointer and the focus, and on every line once one is ticked.
 */
function BackupLine({
  backup,
  checked,
  chosen,
  onToggle,
}: {
  readonly backup: BackupRow;
  readonly checked: boolean;
  readonly chosen: boolean;
  readonly onToggle: (on: boolean) => void;
}) {
  const t = useT();
  const clock = useClock(true);
  const made = formatWhen(Date.parse(backup.created_at), clock);
  const kind = backup.kind === undefined ? t("backups.unknownKind") : t(KINDS[backup.kind]);
  return (
    <li className={styles.row} data-part="backup" data-chosen={chosen || undefined}>
      <CheckboxField
        isSelected={chosen}
        onChange={onToggle}
        aria-label={t("backups.choose", { made, kind })}
      >
        <CheckboxButton className={styles.check}>
          <span className={styles.box} aria-hidden="true">
            {chosen ? <CheckIcon /> : null}
          </span>
          <span className={styles.made}>{made}</span>
          <span className={styles.kind}>
            {kind}
            {backup.state !== "ok" ? (
              <span className={styles.state}>{t("backups.incomplete")}</span>
            ) : checked ? (
              <span className={styles.checked}>{t("backups.checked")}</span>
            ) : null}
          </span>
          <span className={styles.size}>{sizeText(backup.size)}</span>
        </CheckboxButton>
      </CheckboxField>
    </li>
  );
}

/** The confirmation: what goes, the room it frees, and what it costs the spaces it touches. */
function DeleteDialog({
  deletion,
  files,
  onClose,
}: {
  readonly deletion: Deletion;
  readonly files: GroupFolder | undefined;
  readonly onClose: (confirmed: boolean) => void;
}) {
  const t = useT();
  const list = useList();
  const clock = useClock(false);
  const day = (at: string) =>
    formatInstant(Date.parse(at), clock, { day: "numeric", month: "long", year: "numeric" });
  // Its day, time and kind, as its line shows them, so two backups of one day read apart.
  const named = (b: BackupRow) => {
    const at = Date.parse(b.created_at);
    const made = `${formatInstant(at, clock, { day: "numeric", month: "short" })}, ${formatInstant(
      at,
      clock,
      { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
    )}`;
    const kind = b.kind === undefined ? t("backups.unknownKind") : t(KINDS[b.kind]);
    return t("backups.confirmMade", { made, kind });
  };
  const title = t("backups.confirmTitle", { count: deletion.count });
  return (
    <ModalOverlay
      ref={dimMotion}
      className={sheet.overlay}
      isOpen
      isDismissable
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose(false);
      }}
    >
      <Modal className={sheet.modal}>
        <Dialog className={sheet.dialog} role="alertdialog" aria-label={title}>
          <Heading slot="title" level={2} className={sheet.title}>
            {title}
          </Heading>
          {deletion.spaces.map(({ group, picked }) => (
            <p key={group.id} className={sheet.lead}>
              {t("backups.confirmOf", {
                name: group.name ?? group.id,
                count: picked.length,
                dates:
                  picked.length <= 4
                    ? list(picked.map(named))
                    : t("backups.fromTo", {
                        from: day(picked[0]?.created_at ?? ""),
                        to: day(picked[picked.length - 1]?.created_at ?? ""),
                      }),
              })}
            </p>
          ))}
          <p className={sheet.lead}>
            {t("backups.confirmGone", { count: deletion.count, size: sizeText(deletion.size) })}
          </p>
          {files === undefined ? null : (
            <p className={sheet.note} data-machine="">
              {t(deletion.count === 0 ? "backups.confirmFilesOnly" : "backups.confirmFiles", {
                folder: files.path,
                size: sizeText(files.filesSize),
              })}
            </p>
          )}
          {deletion.all.length > 0 ? (
            <p className={sheet.note}>
              {t("backups.confirmAll", {
                names: list(deletion.all.map((g) => g.name ?? g.id)),
                count: deletion.all.length,
              })}
            </p>
          ) : null}
          {deletion.newest.length > 0 ? (
            <p className={sheet.note}>
              {t("backups.confirmNewest", {
                names: list(deletion.newest.map((g) => g.name ?? g.id)),
              })}
            </p>
          ) : null}
          {deletion.unchecked ? (
            <p className={sheet.note}>{t("backups.confirmUnchecked")}</p>
          ) : null}
          {deletion.uncounted.map((folder) => (
            <p key={folder.key} className={sheet.note} data-machine="">
              {t("backups.uncounted", { folder: folder.path, state: folder.state })}
            </p>
          ))}
          <div className={sheet.actions}>
            <Button className={sheet.secondary} slot="close">
              {t("backups.cancel", { count: deletion.count })}
            </Button>
            <Button
              className={sheet.remove}
              data-part="confirm-delete"
              onPress={() => {
                onClose(true);
              }}
            >
              {t("backups.confirmDelete", { count: deletion.count })}
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
