// The space switcher: the space's name and a chevron, which open a small popover with the
// spaces on this computer, the person's own before those that come with the app, which say so.
// Choosing one navigates this tab only: its route takes the new space, the tab takes a fresh
// snapshot and moves its feed to it, and every other tab keeps its own space, view, feed and
// drafts. Each space has Make default, and the computer's default carries a mark.
// The default decides only what a new tab (`/`) and an unbound CLI call open.
//
// Close is `ttasks space close`: the space leaves the list and its folder stays as it is, and a
// toast offers to open it again (closed.tsx). A tab that showed it goes where a new tab goes. With
// background runs of the space working, Close asks first, since closing stops them. A space that
// is not open has Forget, `ttasks space forget`; its question, and Restore's for a damaged space,
// is asked over the closed popover, which would otherwise stand in front of it.
//
// A space whose backups are not working (its daily backup failed, or the newest one does not
// restore) has a quiet mark on the trigger and a note in the popover that says what to run. The
// list is read when the switcher appears, each time it opens, when the tab is shown again and every
// few minutes while it is shown, so the mark comes and goes with the backups.
//
// A restored copy is marked as one, with its folder, whatever else keeps it read-only. A damaged
// space is marked as one: its tab says what happened and offers Restore.
//
// Tutorial, while the list does not hold it, opens the tutorial's space, or makes it the first time.
//
// New space and Open folder open the same form as the first start, over the page; the space it
// makes or opens is where the tab goes next. A folder whose space is open from another folder is
// refused there with the service's words: what is open, what the folder is, what to do. Open
// folder opens once the spaces found are known: arriving after it, they would move its field and
// buttons from under a press.
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Button, Dialog, DialogTrigger, Modal, ModalOverlay, Popover } from "react-aria-components";
import { TUTORIAL_SPACE } from "@ttasks/brand";
import { SignedOut, type WayOutAnswer } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { moveAmongLinks } from "../keys/links.ts";
import { keepClosed, useSayClosed } from "./closed.tsx";
import { useFailure } from "./failure.ts";
import { useToast } from "./frame.ts";
import { CheckIcon, ChevronIcon } from "./Icons.tsx";
import { useAuth, useMachineApi } from "./session.tsx";
import { useBackUpNow } from "./backup-now.ts";
import { withFolders } from "./folders.tsx";
import notOpenCss from "./NotOpen.module.css";
import wayCss from "./WayOut.module.css";
import { ForgetDialog } from "./Forget.tsx";
import { NotOpenNotes, type NotOpenQuestion } from "./NotOpen.tsx";
import { RestoreDialog } from "./Restore.tsx";
import { openedFor } from "./opened.ts";
import { useFoundSpaces } from "./FoundSpaces.tsx";
import { SpaceForm, type SpaceFormMode } from "./SpaceForm.tsx";
import setup from "./Setup.module.css";
import {
  backupTrouble,
  isServed,
  type BackupTrouble,
  landingViewOf,
  listSpaces,
  makeDefault,
  notOpen,
  type SpaceItem,
  type SpaceList,
} from "./spaces.ts";
import css from "./SpaceSwitcher.module.css";
import { useTutorial } from "./tutorial.ts";
import { LANDING } from "@ttasks/client/today";
import { classes } from "./css.ts";
import { dimMotion, surfaceMotion } from "../theme/motion.ts";

const styles = classes(css, [
  "asked",
  "attention",
  "default",
  "dialog",
  "make",
  "mark",
  "name",
  "note",
  "pick",
  "popover",
  "space",
  "spaces",
  "state",
  "title",
  "trigger",
  "add",
  "adds",
  "where",
]);
const sheet = classes(setup, ["dialog", "modal", "overlay", "lead", "secondary"]);
const note = classes(notOpenCss, ["text"]);
const way = classes(wayCss, ["way", "status", "error"]);

const RELIST_MS = 5 * 60_000;

export function SpaceSwitcher({
  space,
  name,
  named,
}: {
  readonly space: string;
  readonly name: string | undefined;
  /**
   * The tab shows nothing of its space: the name comes from the list instead. A tab still loading
   * shows none, so a shown name means the space is loaded.
   */
  readonly named: boolean;
}) {
  const t = useT();
  const api = useMachineApi();
  const auth = useAuth();
  const say = useToast();
  const failure = useFailure();
  const sayClosed = useSayClosed();
  const [list, setList] = useState<SpaceList | "failed" | undefined>(undefined);
  // The menu opens on the current space, also when the list arrives after it opened, unless the
  // person already went elsewhere in it.
  const onCurrent = useCallback(
    (spaces: HTMLUListElement | null) => {
      const dialog = spaces?.closest('[role="dialog"]');
      if (spaces == null || dialog == null || list === undefined) return;
      const active = document.activeElement;
      if (active !== dialog && dialog.contains(active)) return;
      (
        spaces.querySelector<HTMLElement>('a[aria-current="page"]') ??
        spaces.querySelector<HTMLElement>("a")
      )?.focus();
    },
    [list],
  );
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState<SpaceFormMode | undefined>(undefined);
  const tutorial = useTutorial(say);
  const [asking, setAsking] = useState<{ item: SpaceItem; runs: number } | undefined>(undefined);
  const [asked, setAsked] = useState<NotOpenQuestion | undefined>(undefined);
  const navigate = useNavigate();

  const failed = useCallback(
    (error: unknown): boolean => {
      if (error instanceof SignedOut) {
        auth.signedOut();
        return true;
      }
      return false;
    },
    [auth],
  );

  const load = useCallback(() => {
    listSpaces(api).then(setList, (error: unknown) => {
      if (!failed(error)) setList("failed");
    });
  }, [api, failed]);

  // A page left open for days still learns when a daily backup fails or works again.
  useEffect(() => {
    load();
    const visible = () => {
      if (document.visibilityState === "visible") load();
    };
    const timer = setInterval(visible, RELIST_MS);
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [load]);

  const troubles = list === undefined || list === "failed" ? [] : backupTrouble(list);
  const shown =
    name ??
    (!named || list === undefined || list === "failed"
      ? undefined
      : list.spaces.find((item) => item.id === space)?.name);
  const attention =
    list !== undefined &&
    list !== "failed" &&
    list.spaces.some(
      (item) => item.id === space && item.state === "open" && item.backup !== undefined,
    );

  const make = (id: string, title: string) => {
    setBusy(id);
    makeDefault(api, id)
      .then(
        () => {
          say(t("space.madeDefault", { name: title }));
          load();
        },
        (error: unknown) => {
          if (!failed(error)) say(t("space.defaultFailed"));
        },
      )
      .finally(() => {
        setBusy(undefined);
      });
  };

  /** A space a way out got open: the tab goes to it. */
  const opened = (answer: WayOutAnswer) => {
    openedFor(answer.id, answer.copy);
    // The tab's own space opened again: the tab loads it afresh.
    if (answer.id === space) {
      location.assign(`/s/${encodeURIComponent(answer.id)}/${LANDING}`);
      return;
    }
    void navigate({ to: "/s/$space/$view", params: { space: answer.id, view: LANDING } });
  };

  const closeSpace = (item: SpaceItem, stop = false) => {
    setBusy(item.id);
    api
      .closeSpace(item.id, item.copy, stop)
      .then(
        (closed) => {
          if ("runs" in closed) {
            setAsking({ item, runs: closed.runs });
            return;
          }
          const named = {
            ...closed,
            name: closed.name || item.name,
            ...(item.restored === undefined ? {} : { copy: true as const }),
          };
          if (item.id === space) {
            keepClosed(named);
            location.assign("/");
            return;
          }
          sayClosed(named, load);
          load();
        },
        (error: unknown) => {
          const said = failure(error, t("space.closeFailed"));
          if (said !== undefined) say(said);
          load();
        },
      )
      .finally(() => {
        setBusy(undefined);
      });
  };

  return (
    <>
      <DialogTrigger
        onOpenChange={(open) => {
          if (open) load();
        }}
      >
        <Button
          className={styles.trigger}
          aria-label={t(attention ? "space.switchBackup" : "space.switch", { name: shown ?? "" })}
        >
          <span className={styles.name} dir="auto">
            {shown ?? ""}
          </span>
          {attention ? <span className={styles.attention} data-part="backup-attention" /> : null}
          <ChevronIcon />
        </Button>
        <Popover ref={surfaceMotion} className={styles.popover} placement="bottom start" offset={4}>
          <Dialog className={styles.dialog} aria-label={t("space.list")}>
            {({ close }) =>
              list === "failed" ? (
                <p className={styles.note}>{t("space.listFailed")}</p>
              ) : (
                <>
                  <ul className={styles.spaces} ref={onCurrent} onKeyDown={moveAmongLinks}>
                    {(list?.spaces ?? []).map((item) => {
                      const current = item.id === space;
                      const isDefault = list?.default === item.id;
                      const served = isServed(item);
                      return (
                        <li key={item.id} className={styles.space}>
                          {served ? (
                            <Link
                              to="/s/$space/$view"
                              params={{ space: item.id, view: landingViewOf(item.name) }}
                              className={styles.pick}
                              {...(current ? { "aria-current": "page" as const } : {})}
                              onClick={close}
                            >
                              <span className={styles.mark}>{current ? <CheckIcon /> : null}</span>
                              <span className={styles.title} dir="auto">
                                {item.name}
                              </span>
                              {item.restored !== undefined ? (
                                <span className={styles.state} data-part="restored-copy">
                                  {t("space.restoredCopy")}
                                </span>
                              ) : item.state === "read_only" ? (
                                <span className={styles.state} data-reason={item.reason}>
                                  {t(
                                    item.reason === "damaged" ? "space.damaged" : "space.readOnly",
                                  )}
                                </span>
                              ) : item.shipped === true ? (
                                <span className={styles.state}>{t("space.shipped")}</span>
                              ) : null}
                            </Link>
                          ) : (
                            <span className={styles.pick} data-disabled="true">
                              <span className={styles.mark} />
                              <span className={styles.title} dir="auto">
                                {item.name}
                              </span>
                              <span className={styles.state}>{t("space.unavailable")}</span>
                            </span>
                          )}
                          {isDefault ? (
                            <span className={styles.default}>{t("space.default")}</span>
                          ) : (
                            <Button
                              className={styles.make}
                              isDisabled={busy !== undefined}
                              aria-label={t("space.makeDefaultFor", { name: item.name })}
                              onPress={() => {
                                make(item.id, item.name);
                              }}
                            >
                              {t("space.makeDefault")}
                            </Button>
                          )}
                          <Button
                            className={styles.make}
                            data-part="space-close"
                            isDisabled={busy !== undefined}
                            aria-label={t("space.closeFor", { name: item.name })}
                            onPress={() => {
                              close();
                              closeSpace(item);
                            }}
                          >
                            {t("space.close")}
                          </Button>
                          {item.restored === undefined ? null : (
                            <span className={styles.where} data-machine="" dir="auto">
                              {t("space.restoredIn", {
                                at: Date.parse(item.restored.at),
                                folder: item.folder ?? "",
                              })}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {list === undefined ? null : (
                    <NotOpenNotes
                      spaces={notOpen(list)}
                      className={styles.note}
                      onOpened={(answer) => {
                        close();
                        opened(answer);
                      }}
                      onChanged={load}
                      onAsk={(question) => {
                        close();
                        setAsked(question);
                      }}
                    />
                  )}
                  {troubles.map((trouble) => (
                    <TroubleNote
                      key={trouble.id}
                      trouble={trouble}
                      className={styles.note}
                      onMade={load}
                    />
                  ))}
                  <div className={styles.adds}>
                    {(["new", "open"] as const).map((mode) => (
                      <Button
                        key={mode}
                        className={styles.add}
                        onPress={() => {
                          close();
                          setAdding(mode);
                        }}
                      >
                        {t(mode === "new" ? "space.new" : "space.openFolder")}
                      </Button>
                    ))}
                    {list?.spaces.some((item) => item.name === TUTORIAL_SPACE) === true ? null : (
                      <Button
                        className={styles.add}
                        isDisabled={tutorial.busy}
                        onPress={() => {
                          close();
                          tutorial.start();
                        }}
                      >
                        {TUTORIAL_SPACE}
                      </Button>
                    )}
                  </div>
                </>
              )
            }
          </Dialog>
        </Popover>
      </DialogTrigger>
      <AddSpace mode={adding} onMode={setAdding} here={space} />
      {asked?.kind === "forget" ? (
        <ForgetDialog
          entry={asked.entry}
          onForgotten={load}
          onClose={() => {
            setAsked(undefined);
          }}
        />
      ) : null}
      {asked?.kind === "restore" ? (
        <RestoreDialog
          space={asked.entry.space}
          folder={asked.entry.folder}
          name={asked.entry.name}
          offer={asked.offer}
          onDone={(answer) => {
            setAsked(undefined);
            opened(answer);
          }}
          onChanged={() => {
            setAsked(undefined);
            load();
          }}
          onClose={() => {
            setAsked(undefined);
          }}
        />
      ) : null}
      {asking === undefined ? null : (
        <ModalOverlay
          ref={dimMotion}
          className={sheet.overlay}
          isOpen
          isDismissable
          onOpenChange={(open) => {
            if (!open) setAsking(undefined);
          }}
        >
          <Modal className={sheet.modal}>
            <Dialog
              className={sheet.dialog}
              role="alertdialog"
              aria-label={t("space.closeFor", { name: asking.item.name })}
            >
              <p className={sheet.lead} dir="auto">
                {t("space.closeRuns", { count: asking.runs, name: asking.item.name })}
              </p>
              <div className={styles.asked}>
                <Button className={sheet.secondary} slot="close">
                  {t("space.closeCancel")}
                </Button>
                <Button
                  className={sheet.secondary}
                  data-part="space-close-confirm"
                  onPress={() => {
                    setAsking(undefined);
                    closeSpace(asking.item, true);
                  }}
                >
                  {t("space.close")}
                </Button>
              </div>
            </Dialog>
          </Modal>
        </ModalOverlay>
      )}
    </>
  );
}

/**
 * New space and Open folder, in a window over the page: the space it makes or opens is where the tab
 * goes next. Open folder shows once the spaces found are known.
 */
/** A space whose backups are not working: what to do, and Back up now beside the command it names. */
function TroubleNote({
  trouble,
  className,
  onMade,
}: {
  readonly trouble: BackupTrouble;
  readonly className: string;
  readonly onMade: () => void;
}) {
  const t = useT();
  const say = useToast();
  // The note goes once the backup passed: the files it leaves out are said where they stay seen.
  const now = useBackUpNow(trouble.id, (lost) => {
    if (lost !== undefined) say(lost);
    onMade();
  });
  return (
    <div className={className} data-part="backup-trouble" data-why={trouble.why}>
      <p className={note.text} dir="auto">
        {t("space.backupTrouble", { name: trouble.name, why: trouble.why })}
      </p>
      <div className={way.way}>
        <Button
          className={sheet.secondary}
          data-part="backup-now"
          isDisabled={now.working}
          onPress={now.start}
        >
          {t("backups.now")}
        </Button>
        <p className={way.status} role="status" dir="auto">
          {now.working ? t("backups.making") : null}
        </p>
        {now.said === undefined ? null : (
          <p className={way.error} role="alert" dir="auto">
            {withFolders(now.said)}
          </p>
        )}
      </div>
    </div>
  );
}

export function AddSpace({
  mode,
  onMode,
  here,
}: {
  /** The form shown, or none. */
  readonly mode: SpaceFormMode | undefined;
  readonly onMode: (mode: SpaceFormMode | undefined) => void;
  /** The tab's space, if it names one. */
  readonly here?: string;
}) {
  const t = useT();
  const api = useMachineApi();
  const say = useToast();
  const navigate = useNavigate();
  const found = useFoundSpaces(api, mode !== undefined);
  return (
    <ModalOverlay
      ref={dimMotion}
      className={sheet.overlay}
      isOpen={mode === "new" || (mode === "open" && found !== undefined)}
      onOpenChange={(open) => {
        if (!open) onMode(undefined);
      }}
      isDismissable
    >
      <Modal className={sheet.modal}>
        <Dialog
          className={sheet.dialog}
          aria-label={t(mode === "open" ? "start.openTitle" : "start.title")}
        >
          <SpaceForm
            mode={mode ?? "new"}
            dialog={{ onMode, headingLevel: 2 }}
            found={found}
            onMade={(made) => {
              onMode(undefined);
              if (made.notRemembered !== undefined) say(made.notRemembered);
              openedFor(made.id, made.copy);
              // A folder of the tab's own space (its copy opened after the space was closed):
              // the tab loads it afresh, as the session it had was of the copy that closed.
              if (made.id === here) {
                location.assign(`/s/${encodeURIComponent(made.id)}/${LANDING}`);
                return;
              }
              void navigate({ to: "/s/$space/$view", params: { space: made.id, view: LANDING } });
            }}
          />
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
