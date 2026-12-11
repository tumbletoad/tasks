// Settings > Backups: the backups folder, a space's own folder, every backup TTasks finds and
// deleting them. The folders come from the settings alone and show at once; each folder's backups
// show as that folder answers, and one that has not answered yet says so while the page stays in
// use. A change of folder is proved by a backup into it before it is kept, and says where the
// earlier backups stay. A delete says exactly what goes and that it does not come back.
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
import { Refused, type Api } from "../api.ts";
import { FolderDialog } from "../folder/FolderDialog.tsx";
import { useList, useT, type Translate } from "../i18n/intl.tsx";
import { FolderIcon } from "../row/icons.tsx";
import { useClock } from "../row/useClock.ts";
import { FolderPill } from "../task/FolderChip.tsx";
import { dimMotion } from "../theme/motion.ts";
import type { MenuEntry } from "./ContextMenu.tsx";
import { classes } from "./css.ts";
import { useToast } from "./frame.ts";
import { fullPath, useMachine } from "./machine.ts";
import {
  deletionOf,
  groupsOf,
  leftBehind,
  sizeText,
  type Deletion,
  type Group,
  type GroupFolder,
} from "./backups.ts";
import css from "./Backups.module.css";
import settingsCss from "./Settings.module.css";
import setupCss from "./Setup.module.css";

const styles = classes(css, [
  "bar",
  "box",
  "check",
  "folder",
  "group",
  "groups",
  "heading",
  "kind",
  "list",
  "made",
  "path",
  "quiet",
  "row",
  "size",
  "space",
  "spaces",
  "state",
  "checked",
  "total",
]);
const settings = classes(settingsCss, [
  "section",
  "setting",
  "label",
  "description",
  "status",
  "button",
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
]);

/** The service's sentence for a refusal, as the folder window says it. */
const said = (error: unknown): Error & { code: string } =>
  Object.assign(
    new Error(error instanceof Refused && error.said !== undefined ? error.said : ""),
    { code: error instanceof Refused ? error.code : "failed" },
  );

const KINDS = {
  daily: "backups.daily",
  manual: "backups.manual",
  "pre-migrate": "backups.preMigrate",
  "pre-claim": "backups.preClaim",
} as const;

/** What a person chose to delete: backups by their IDs, and the folder whose attached files go. */
interface Asked {
  readonly ids: ReadonlySet<string>;
  readonly files?: GroupFolder;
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

  /** The folders, then each folder's backups as it answers; a refresh keeps what it showed. */
  const load = useCallback(
    (next?: BackupsView) => {
      if (api === undefined) return;
      const reading = (v: BackupsView) => {
        setView(v);
        for (const f of v.folders) {
          api.backupsRead(f.key).then(
            (read) => {
              setReads((m) => new Map(m).set(f.key, read));
            },
            () => {
              setReads((m) => new Map(m).set(f.key, { key: f.key, state: "unreadable" }));
            },
          );
        }
      };
      if (next !== undefined) reading(next);
      else {
        api.backups().then(reading, () => {
          setFailed(true);
        });
      }
    },
    [api],
  );
  useEffect(load, [load]);

  const groups = useMemo(
    () => (view === undefined ? [] : groupsOf(view, reads)),
    [view, reads],
  );

  if (api === undefined || view === undefined) {
    return failed ? <p className={settings.description}>{t("backups.failed")}</p> : null;
  }

  const afterChange = (done: BackupsChanged) => {
    load(done.view);
    const now = done.view;
    const where = (choosing?.space === undefined
      ? now.chosen
      : now.spaces.find((s) => s.id === choosing.space?.id)?.folder) ?? now.chosen ?? now.own;
    setChanged(
      [
        t("backups.changed", { folder: where }),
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
      afterChange(await api.backupsFolder(folder, space?.id));
    } catch (error) {
      throw said(error);
    }
  };

  const remove = (what: Asked) => {
    const ids = [...what.ids];
    api.backupsDelete(ids, what.files !== undefined).then(
      (done) => {
        setChosen(new Set());
        say(
          [
            t("backups.deleted", { count: done.removed, size: sizeText(done.freed) }),
            done.kept.length === 0 ? "" : t("backups.kept", { count: done.kept.length }),
          ]
            .filter((s) => s !== "")
            .join(" "),
        );
        load();
      },
      () => {
        say(t("backups.notDeleted"));
        load();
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
  const nothing = groups.every((g) => g.folders.every((f) => f.backups.length === 0));
  const reading = groups.some((g) => g.folders.some((f) => f.state === "reading"));

  return (
    <section className={settings.section} data-part="backups">
      <p className={settings.description}>{t("backups.lead")}</p>
      <div className={settings.setting} data-setting="folder">
        <span className={settings.label}>{t("backups.folder")}</span>
        <BackupsPill
          api={api}
          view={view}
          path={view.chosen ?? view.own}
          onChoose={() => {
            setChoosing({});
          }}
          onDefault={
            view.chosen === undefined
              ? undefined
              : () => {
                  change(null).catch((error: unknown) => {
                    say(error instanceof Error && error.message !== "" ? error.message : t("backups.notChanged"));
                  });
                }
          }
          defaultText={t("backups.useOwn")}
        />
      </div>
      {view.spaces.length === 0 ? null : (
        <div className={settings.setting} data-setting="spaces">
          <span className={settings.label}>{t("backups.spaces")}</span>
          <ul className={styles.spaces}>
            {view.spaces.map((space) => (
              <li key={space.id} className={styles.space}>
                <span className={styles.heading}>{space.name ?? space.id}</span>
                <BackupsPill
                  api={api}
                  view={view}
                  path={space.folder}
                  words={t("backups.followsDefault")}
                  onChoose={() => {
                    setChoosing({ space });
                  }}
                  onDefault={
                    space.folder === undefined
                      ? undefined
                      : () => {
                          change(null, space).catch((error: unknown) => {
                            say(error instanceof Error && error.message !== "" ? error.message : t("backups.notChanged"));
                          });
                        }
                  }
                  defaultText={t("backups.useDefault")}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      {changed === undefined ? null : (
        <p className={settings.status} role="status" data-machine="">
          {changed}
        </p>
      )}
      <div className={settings.setting} data-setting="found">
        <span className={settings.label}>{t("backups.found")}</span>
        {chosen.size === 0 ? null : (
          <div className={styles.bar} data-part="chosen">
            <span>{t("backups.chosen", { count: choice.count, size: sizeText(choice.size) })}</span>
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
          </div>
        )}
        {nothing && !reading ? (
          <p className={settings.description}>{t("backups.empty")}</p>
        ) : (
          <div className={styles.groups}>
            {groups.map((group) => (
              <SpaceBackups
                key={group.id}
                group={group}
                chosen={chosen}
                onToggle={toggle}
                onDeleteAll={(folder) => {
                  setAsked({ ids: new Set(folder.backups.map((b) => b.id)), files: folder });
                }}
              />
            ))}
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
          start={
            (choosing.space === undefined ? view.chosen : choosing.space.folder) ?? ""
          }
          onClose={() => {
            setChoosing(undefined);
          }}
          onChoose={(folder) => change(folder, choosing.space)}
          {...((choosing.space === undefined ? view.chosen : choosing.space.folder) === undefined
            ? {}
            : {
                onClear: () => change(null, choosing.space),
                clearLabel: t(choosing.space === undefined ? "backups.useOwn" : "backups.useDefault"),
              })}
        />
      )}
      {asked === undefined ? null : (
        <DeleteDialog
          deletion={deletionOf(groups, asked.ids, asked.files)}
          files={asked.files}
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
 * A backups folder's pill: its path, or words where it follows the default; a press opens the
 * folder window, and a right click offers Copy path, Open folder and the way back to the default.
 */
function BackupsPill({
  api,
  view,
  path,
  words,
  onChoose,
  onDefault,
  defaultText,
}: {
  readonly api: Api;
  readonly view: BackupsView;
  readonly path: string | undefined;
  readonly words?: string;
  readonly onChoose: () => void;
  readonly onDefault: (() => void) | undefined;
  readonly defaultText: string;
}) {
  const t = useT();
  const say = useToast();
  const { home } = useMachine();
  const key = view.folders.find((f) => f.path === path)?.key;
  const menu: MenuEntry[] = [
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
    ...(key === undefined
      ? []
      : [
          {
            kind: "action",
            id: "open",
            text: t("folder.open"),
            part: "show-folder",
            run: () => {
              api.backupsShow(key).catch((error: unknown) => {
                say(error instanceof Refused && error.said !== undefined ? error.said : t("backups.notShown"));
              });
            },
          } as const,
        ]),
    ...(onDefault === undefined
      ? []
      : [{ kind: "action", id: "default", text: defaultText, part: "use-default", run: onDefault } as const]),
  ];
  return (
    <FolderPill
      state={path === undefined ? "none" : "here"}
      icon={<FolderIcon />}
      path={path}
      words={words}
      onChoose={onChoose}
      menu={menu}
    />
  );
}

/** A space's backups: its name, then each folder's backups, newest first. */
function SpaceBackups({
  group,
  chosen,
  onToggle,
  onDeleteAll,
}: {
  readonly group: Group;
  readonly chosen: ReadonlySet<string>;
  readonly onToggle: (id: string, on: boolean) => void;
  readonly onDeleteAll: (folder: GroupFolder) => void;
}) {
  const t = useT();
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
  // A folder is named when the space's backups stand in more than one, or not where they go now.
  const named = group.folders.length > 1 || group.folders.some((f) => !f.current);
  return (
    <section className={styles.group} data-part="space-backups" aria-label={name}>
      <h3 className={styles.heading}>
        {name}
        {total === 0 ? null : <span className={styles.total}>{sizeText(total)}</span>}
      </h3>
      {group.folders.map((folder) => (
        <FolderBackups
          key={folder.key}
          folder={folder}
          checked={group.checked}
          named={named}
          chosen={chosen}
          onToggle={onToggle}
          onDeleteAll={leftBehind(folder) ? () => {
            onDeleteAll(folder);
          } : undefined}
        />
      ))}
    </section>
  );
}

function FolderBackups({
  folder,
  checked,
  named,
  chosen,
  onToggle,
  onDeleteAll,
}: {
  readonly folder: GroupFolder;
  readonly checked: string | undefined;
  readonly named: boolean;
  readonly chosen: ReadonlySet<string>;
  readonly onToggle: (id: string, on: boolean) => void;
  readonly onDeleteAll: (() => void) | undefined;
}) {
  const t = useT();
  const words =
    folder.state === "reading"
      ? t("backups.looking")
      : folder.state === "away"
        ? t("backups.away")
        : folder.state === "unreadable"
          ? t("backups.unreadable")
          : folder.backups.length === 0
            ? t("backups.none")
            : undefined;
  return (
    <div className={styles.folder} data-state={folder.state}>
      {named || words !== undefined ? (
        <p className={styles.path}>
          {named ? (
            <span data-machine="" dir="ltr">
              {folder.path}
            </span>
          ) : null}
          {words === undefined ? null : <span className={styles.quiet}>{words}</span>}
          {onDeleteAll === undefined ? null : (
            <Button className={settings.button} data-part="delete-all" onPress={onDeleteAll}>
              {t("backups.deleteAll")}
            </Button>
          )}
        </p>
      ) : null}
      {folder.backups.length === 0 ? null : (
        <ul className={styles.list}>
          {folder.backups.map((b) => (
            <BackupLine
              key={b.id}
              backup={b}
              checked={b.created_at === checked}
              chosen={chosen.has(b.id)}
              onToggle={(on) => {
                onToggle(b.id, on);
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A backup: when it was made, its kind and size. "Incomplete" where its files are not whole; only
 * the one upkeep's trial restore last checked says so: a whole backup is not yet one that restores.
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
          <span className={styles.box} aria-hidden="true" />
          <span className={styles.made}>{made}</span>
          <span className={styles.kind}>{kind}</span>
          <span className={styles.size}>{sizeText(backup.size)}</span>
          {backup.state !== "ok" ? (
            <span className={styles.state}>{t("backups.incomplete")}</span>
          ) : checked ? (
            <span className={styles.checked}>{t("backups.checked")}</span>
          ) : null}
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
          {deletion.spaces.map(({ group, made }) => (
            <p key={group.id} className={sheet.lead}>
              {t("backups.confirmOf", {
                name: group.name ?? group.id,
                count: made.length,
                dates: datesOf(made, day, list, t),
              })}
            </p>
          ))}
          <p className={sheet.lead}>{t("backups.confirmGone", { size: sizeText(deletion.size) })}</p>
          {files === undefined ? null : (
            <p className={sheet.note} data-machine="">
              {t("backups.confirmFiles", { folder: files.path, size: sizeText(files.filesSize) })}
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
              {t("backups.confirmNewest", { names: list(deletion.newest.map((g) => g.name ?? g.id)) })}
            </p>
          ) : null}
          {deletion.unchecked ? <p className={sheet.note}>{t("backups.confirmUnchecked")}</p> : null}
          <div className={sheet.actions}>
            <Button className={sheet.secondary} slot="close">
              {t("backups.cancel")}
            </Button>
            <Button
              className={sheet.secondary}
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

/** The days backups were made: each of a few, or the first and the last of many. */
function datesOf(
  made: readonly string[],
  day: (at: string) => string,
  list: (items: readonly string[]) => string,
  t: Translate,
): string {
  const days = [...new Set(made.map(day))];
  if (days.length <= 4) return list(days);
  return t("backups.fromTo", { from: days[0] ?? "", to: days[days.length - 1] ?? "" });
}
