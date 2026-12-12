// The frame every view sits in: the sidebar of views and areas, whose right edge drags its width
// (SidebarEdge.tsx), the top row, the status bar for service problems, the routed view centred in
// its room, and the side panel. Views have no heading; the active sidebar item and the tab's title
// name the view. The top row starts over the side menu with its button (StartGroup.tsx), holds the
// top bar over the main view, and ends with the panel's tabs while it shows, then its buttons.
// Below 1,024 px the sidebar becomes a drawer behind that button. Settings opens in a window over
// whatever is on screen (settings-address.tsx). A tab that shows nothing of its space shows none of
// this, only the page between spaces (Between.tsx).
import { Outlet, useParams, useRouter, useRouterState } from "@tanstack/react-router";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { useEdits } from "../edit/useEdits.ts";
import { useT } from "../i18n/intl.tsx";
import { actionOf, is, noteInput, viewOf, windowOver } from "../keys/keymap.ts";
import { arrive, inPanel, paneOf, reachList, walk } from "../list/reach.ts";
import { Going, waiting } from "../keys/waiting.ts";
import { Sheet, SheetContext } from "../keys/Sheet.tsx";
import { UnshownSpace } from "./Between.tsx";
import { ClosedArrival } from "./closed.tsx";
import { askField } from "./field.ts";
import { ToastContext, type SayHow, type ToastAction } from "./frame.ts";
import { Toast, type Shown, type ToastHandle } from "./Toast.tsx";
import { SettingsWindow } from "./Settings.tsx";
import { routineOf } from "../routine/address.ts";
import { NewRoutineWindow } from "../routine/NewRoutineWindow.tsx";
import { RoutineAt } from "../routine/RoutineCard.tsx";
import { valueOf, windowShown, windowTask } from "../window/address.ts";
import { useTaskWindow } from "../window/history.ts";
import { ProjectAt } from "./ProjectWindow.tsx";
import { settingsOf } from "./settings-address.tsx";
import { staleWay } from "./stale.ts";
import { updating, useUpdates } from "./updates.ts";
import { Tasks } from "../task/Tasks.tsx";
import { useLive } from "../store/hooks.ts";
import { showsNothing } from "../store/store.ts";
import { useMachine } from "./machine.ts";
import css from "./Shell.module.css";
import { projectTarget, Sidebar } from "./Sidebar.tsx";
import { useRevealMore } from "./folds.ts";
import { SidebarEdge, sidebarWidth, useSidebarChoice } from "./SidebarEdge.tsx";
import { usePageWidth } from "./viewport.ts";
import { SpaceBar } from "./SpaceBar.tsx";
import { menuIsDrawer, SideMenuButton, StartGroup, useSideMenuHidden } from "./StartGroup.tsx";
import { Tips } from "./Tips.tsx";
import { linkWay, PanelContext } from "../panel/context.ts";
import { PanelButtons, SidePanel, usePanelHost } from "../panel/Panel.tsx";
import { Session } from "../context.ts";
import { TopBar } from "./TopBar.tsx";
import { classes } from "./css.ts";
import { desktop } from "../desktop.ts";
import { dimMotion } from "../theme/motion.ts";

const styles = classes(css, [
  "bar",
  "column",
  "drawer",
  "drawerBody",
  "drawerLinks",
  "frame",
  "end",
  "line",
  "main",
  "overlay",
  "sidebar",
  "skip",
  "start",
  "top",
]);

/** A toast as a tab that saves nothing more shows it: its words, no action. */
function withoutAction(toast: Shown | undefined): Shown | undefined {
  if (toast?.action === undefined && toast?.second === undefined) return toast;
  const { key, kind, text } = toast;
  return { key, kind, text };
}

export function Shell({ space }: { readonly space: string }) {
  const state = useLive();
  const { live } = useContext(Session);
  if (showsNothing(state)) return <UnshownSpace space={space} copy={live.copy} gone={state.gone} />;
  return <Frame space={space} />;
}

function Frame({ space }: { readonly space: string }) {
  const t = useT();
  const state = useLive();
  const { live } = useContext(Session);
  // How far the rows on screen reach in the space's history: a browser test presses only once the
  // page shows what the service holds.
  const shownAsOf = useSyncExternalStore(live.subscribe, () => live.store.asOf);
  const edits = useEdits();
  const [toast, setToast] = useState<Shown | undefined>(undefined);
  const toastHandle = useRef<ToastHandle | undefined>(undefined);
  const plain = useRef(0);
  const [drawer, setDrawer] = useState(false);
  const [menuHidden, setMenuHidden] = useSideMenuHidden();
  const toggleSideMenu = useCallback(() => {
    if (menuIsDrawer()) setDrawer((open) => !open);
    else setMenuHidden((hidden) => !hidden);
  }, [setMenuHidden]);
  // Archived in the sidebar, open or folded: the side menu and the drawer show the same.
  const [shelf, setShelf] = useState(false);
  const [tabsAt, setTabsAt] = useState<HTMLDivElement | null>(null);
  const [sheet, setSheet] = useState(false);
  // `g` waits for its second key: the side menu shows each view's letter, and the projects' `p`.
  const [going, setGoing] = useState(false);
  const router = useRouter();
  const side = useRef<HTMLElement>(null);
  const { singleKeys } = useMachine();
  const page = usePageWidth();
  const menuChoice = useSidebarChoice();
  // The panel divides the room the side menu leaves at its own width with the list.
  const panel = usePanelHost(
    space,
    !menuHidden && !menuIsDrawer() ? sidebarWidth(menuChoice, page).own : 0,
  );
  const panelNow = useRef(panel);
  panelNow.current = panel;
  // The side menu gives way to the panel beside the list.
  const sidebar = sidebarWidth(menuChoice, page, panel.mode === "beside" ? panel.width : 0);
  // The panel's button and key: shown, the focus goes into it; hidden, back to the main view.
  const togglePanel = useCallback(() => {
    const now = panelNow.current;
    if (now.mode === "hidden") {
      now.moves.setOpen(true);
      now.enter();
      return;
    }
    const inside = inPanel(document.activeElement);
    now.moves.setOpen(false);
    if (inside) now.toMain();
  }, []);
  // Going to a view, also the one on screen, gives it back; a link the command key put in the panel
  // goes nowhere.
  const toView = useCallback((click?: MouseEvent) => {
    if (click === undefined || linkWay(click, true) !== "panel") panelNow.current.leave();
  }, []);
  // The panel takes the focus: the drawer, a dialog that would keep it, goes.
  useEffect(() => {
    if (panel.focusAsked > 0) setDrawer(false);
  }, [panel.focusAsked]);
  const sheetControl = useMemo(
    () => ({
      open: () => {
        setSheet(true);
      },
    }),
    [],
  );
  const here = useParams({ strict: false });
  useRevealMore("view" in here ? here.view : undefined);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const pathBefore = useRef(path);
  useEffect(() => {
    if (pathBefore.current === path) return;
    pathBefore.current = path;
    toView();
  }, [path, toView]);
  // The one window the address shows, of those the shell holds: Settings, a routine's, a project's
  // or a new routine's.
  const shown = useRouterState({ select: (s) => windowShown(s.location) });
  const welcomed = useRouterState({ select: (s) => s.location.state.welcomed === true });
  const settings = useRouterState({
    select: (s) => settingsOf(s.location.search as Record<string, unknown>),
  });
  const routine = useRouterState({
    select: (s) => routineOf(s.location.search as Record<string, unknown>),
  });
  const project = useRouterState({
    select: (s) => valueOf(s.location.search as Record<string, unknown>, "project"),
  });
  const task = useRouterState({ select: (s) => windowTask(s.location, space) });
  const onExpand = useTaskWindow();
  // The tab's copy of its space is gone: nothing more is saved from it, so nothing invites a change.
  const ended = state.gone !== undefined;
  const endedNow = useRef(ended);
  endedNow.current = ended;

  // A message from any component, with an action when it asks something; the edits' toasts carry
  // their own.
  const say = useCallback((text: string, action?: ToastAction, how?: SayHow) => {
    plain.current -= 1;
    const key = plain.current;
    const outlives = how?.outlivesView === true ? { outlives: true } : {};
    setToast(
      action === undefined
        ? { key, kind: "info", text, ...outlives }
        : how?.plain === true
          ? { key, kind: "info", text, action, stays: true, ...outlives }
          : { key, kind: "error", text, action, ...outlives },
    );
    how?.until?.addEventListener(
      "abort",
      () => {
        setToast((shown) => (shown?.key === key ? undefined : shown));
      },
      { once: true },
    );
  }, []);
  useEffect(
    () =>
      edits.onToast((next) => {
        // The edits take away only a toast of theirs: a message of the page's own stays.
        setToast((shown) =>
          next === undefined && shown !== undefined && shown.key < 0 ? shown : next,
        );
      }),
    [edits],
  );
  // The window's keys or Ctrl and the wheel changed the scale: its percent, briefly. A toast with
  // an action (an Undo) keeps its place: the window shows the new scale anyway.
  useEffect(
    () =>
      desktop?.scale.onChange((scale) => {
        plain.current -= 1;
        const key = plain.current;
        const text = t("scale.now", { scale });
        setToast((shown) => (shown?.action === undefined ? { key, kind: "info", text } : shown));
      }),
    [t],
  );
  // A link the window handed to the system, which refused it: why, and its address to copy.
  useEffect(
    () =>
      desktop?.onNotOpened((address, why) => {
        say(why === "" ? t("link.notOpened") : t("link.notOpenedWhy", { why }), {
          label: { id: "window.copyLink" },
          run: () => {
            navigator.clipboard.writeText(address).then(
              () => {
                say(t("window.linkCopied"));
              },
              () => {
                say(t("row.copyFailed"));
              },
            );
          },
        });
      }),
    [say, t],
  );
  const done = useCallback((key: number) => {
    setToast((shown) => (shown?.key === key ? undefined : shown));
  }, []);

  // The page's own keys (keymap.ts): undo and redo (a text field keeps Ctrl+Z for its own text),
  // F6 to the toast's action, a new task, search, the sheet, a view by `g` and its letter, and the
  // way into the list. A key a part of the page took first (an editor, the list) is that part's.
  useEffect(() => {
    // j, k and the arrows from outside the list and a window (the page, the side menu after a view
    // was chosen): to the list's current row, or its first, so the next press moves in it. The
    // list takes its own keys first. A view without a task list walks its rows instead.
    const toList = (event: KeyboardEvent): boolean => {
      const move = actionOf(event, "list", singleKeys);
      if (move !== "next" && move !== "previous") return false;
      if (windowOver()) return false;
      const from = event.target instanceof Element ? event.target : null;
      const pane = paneOf(from);
      return reachList(pane) || walk(pane, from, move);
    };
    const wait = waiting((key) => {
      setGoing(key !== undefined);
      // The project `g p` goes to shows its `p`: found as the key finds it.
      side.current?.querySelector("[data-go-target]")?.removeAttribute("data-go-target");
      if (key !== undefined) projectTarget(side.current)?.setAttribute("data-go-target", "");
    });
    // A press of the pointer goes somewhere too: the letters go.
    const onPointer = () => {
      wait.stop();
    };
    const onKey = (event: KeyboardEvent) => {
      const waited = wait.take();
      if (event.defaultPrevented) return;
      // The drawer is a dialog, where the page's keys wait: its own key closes it.
      if (
        is(event, "side-menu") &&
        event.target instanceof Element &&
        event.target.closest("[data-drawer]") !== null
      ) {
        event.preventDefault();
        setDrawer(false);
        return;
      }
      // A window over the page holds the person's work: `g` waits until it closes.
      const go = windowOver() ? undefined : actionOf(event, "go", singleKeys, waited);
      const action = go === undefined ? actionOf(event, "page", singleKeys) : undefined;
      if (action === "message") {
        if (toastHandle.current?.focusAction() === true) event.preventDefault();
        return;
      }
      if (endedNow.current && action !== "sheet") return;
      const view = viewOf(go);
      if (view !== undefined) toView();
      if (go === "go") wait.start(event.key);
      else if (go === "go-projects") {
        // A hidden side menu shows; below 1,024 px the menu is the drawer's: it opens on its projects.
        if (side.current?.checkVisibility() === true) projectTarget(side.current)?.focus();
        else if (!menuIsDrawer()) {
          setMenuHidden(false);
          requestAnimationFrame(() => {
            projectTarget(side.current)?.focus();
          });
        } else {
          setDrawer(true);
          requestAnimationFrame(() => {
            projectTarget(document.querySelector("[data-drawer]"))?.focus();
          });
        }
      } else if (view !== undefined) {
        const to = router.buildLocation({ to: "/s/$space/$view", params: { space, view } });
        if (router.state.location.href === to.href) arrive();
        else {
          // Into the view once it is drawn: the location changes before the view does.
          const off = router.subscribe("onRendered", ({ toLocation }) => {
            off();
            if (toLocation.href === to.href) arrive();
          });
          void router.navigate({ href: to.href });
        }
      }
      // The top field and the panel are behind a window: they wait until the window closes.
      else if (
        (action === "new" ||
          action === "search" ||
          action === "panel" ||
          action === "panel-wide") &&
        windowOver()
      )
        return;
      else if (action === "panel") togglePanel();
      else if (action === "panel-wide") {
        const now = panelNow.current;
        if (now.mode === "hidden" || now.state.tabs.length === 0) return;
        now.moves.setWide(!now.state.wide);
      } else if (action === "undo") void edits.undo();
      else if (action === "redo") void edits.redo();
      else if (action === "new") askField({ kind: "new" });
      else if (action === "search") {
        // The field is the main view's: a panel in the view's place gives it back first.
        const now = panelNow.current;
        if (now.mode === "cover") {
          now.leave();
          requestAnimationFrame(() => {
            askField({ kind: "search" });
          });
        } else askField({ kind: "search" });
      } else if (action === "sheet") setSheet(true);
      else if (action === "side-menu") toggleSideMenu();
      // The window has no browser to go back: a browser tab's own keys do it there.
      else if (action === "back" && desktop !== undefined) history.back();
      else if (action === "forward" && desktop !== undefined) history.forward();
      else if (!toList(event)) return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("input", noteInput, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("input", noteInput, true);
      wait.stop();
    };
  }, [edits, singleKeys, router, space, setMenuHidden, toggleSideMenu, togglePanel, toView]);
  // A page that changes by other means (a key, a link in the page) closes the drawer too.
  useEffect(() => {
    setDrawer(false);
  }, [path]);
  // Another view leaves a toast with nothing to take back behind, unless it is marked to outlive
  // the change (an add that opens what it made), and then only that one. One with an action stays:
  // what it takes back was just done, or it asks something. An error stays until it is dismissed.
  useEffect(() => {
    setToast((shown) =>
      shown === undefined || shown.action !== undefined || shown.kind === "error"
        ? shown
        : shown.outlives === true
          ? { ...shown, outlives: false }
          : undefined,
    );
  }, [path]);

  let content: ReactNode;
  // A task's window stands over a view: none while the page shows none.
  let over = false;
  if (state.phase === "starting" || state.phase === "connecting") {
    content = <p className={styles.line}>{t("app.starting")}</p>;
  } else {
    content = <Outlet />;
    over = true;
  }

  return (
    <ToastContext.Provider value={say}>
      <ClosedArrival />
      <PanelContext value={panel}>
        <Tasks task={over ? task : undefined} onExpand={onExpand} page={path}>
          <SheetContext.Provider value={sheetControl}>
            <Going.Provider value={going}>
              <div
                className={styles.frame}
                data-phase={state.phase}
                data-welcomed={welcomed || undefined}
                data-going={going || undefined}
                data-menu={menuHidden ? "hidden" : undefined}
                data-panel={panel.mode === "hidden" ? undefined : panel.mode}
                data-panel-fits={panel.fits || undefined}
                data-desktop={desktop === undefined ? undefined : ""}
                style={
                  {
                    "--k-sidebar": `${String(sidebar.width)}px`,
                    "--k-panel": `${String(panel.width)}px`,
                  } as CSSProperties
                }
              >
                {/* Focus moves without following the link: a `#main` entry would not hold the search the
              tab's entry holds (route.ts). */}
                <a
                  className={styles.skip}
                  href="#main"
                  onClick={(event) => {
                    event.preventDefault();
                    // To the list's row, where j and k work; a view without rows takes it whole.
                    if (!reachList()) document.getElementById("main")?.focus();
                  }}
                >
                  {t("app.skip")}
                </a>
                <StartGroup menuHidden={menuHidden} drawer={drawer} onSideMenu={toggleSideMenu} />
                <nav
                  ref={side}
                  className={styles.sidebar}
                  aria-label={t("nav.label")}
                  onClick={(event) => {
                    if ((event.target as Element).closest("a[href]") !== null) toView(event);
                  }}
                >
                  <Sidebar space={space} shelfOpen={shelf} onShelf={setShelf} />
                  <SidebarEdge sidebar={sidebar} />
                </nav>
                <div className={styles.column}>
                  {/* A panel in the view's place covers the field too. */}
                  <header className={styles.top} inert={panel.mode === "cover"}>
                    <TopBar
                      space={space}
                      live={(state.phase === "live" || state.phase === "offline") && !ended}
                      ended={ended}
                    />
                  </header>
                  {/* The panel's tabs: drawn over the panel, reached by the keyboard after the field. */}
                  <div ref={setTabsAt} />
                  <div className={styles.end} data-slot="top-end">
                    <PanelButtons host={panel} onToggle={togglePanel} />
                  </div>
                  {/* Settings > About says these two itself, where a person who updates looks: a bar
                      would say them twice, and behind its window, out of reach. */}
                  {state.stale && settings !== "about" ? <StaleBar /> : null}
                  {/* A page of an older build is refused by the service, which runs: it is not offline. */}
                  {state.phase === "offline" && !state.stale ? <OfflineBar /> : null}
                  {state.installed !== undefined && !state.stale && settings !== "about" ? (
                    <div className={styles.bar} role="status" data-part="installed">
                      {t("app.installed", {
                        version: state.installed.version,
                        running: state.installed.running,
                      })}
                    </div>
                  ) : null}
                  <SpaceBar state={state} />
                  <main
                    id="main"
                    tabIndex={-1}
                    className={styles.main}
                    data-as-of={shownAsOf}
                    // A panel in the view's place leaves the view where it was, out of reach.
                    inert={panel.mode === "cover"}
                  >
                    {content}
                  </main>
                </div>
                <SidePanel host={panel} tabsAt={tabsAt} />
                <ModalOverlay
                  ref={dimMotion}
                  className={styles.overlay}
                  isOpen={drawer}
                  onOpenChange={setDrawer}
                  isDismissable
                >
                  <Modal className={styles.drawer}>
                    <Dialog
                      className={styles.drawerBody}
                      aria-label={t("nav.label")}
                      data-drawer=""
                    >
                      <div className={styles.start}>
                        <SideMenuButton
                          expanded
                          onPress={() => {
                            setDrawer(false);
                          }}
                        />
                      </div>
                      {/* A link closes the drawer, also the one to the view already on screen. */}
                      <div
                        className={styles.drawerLinks}
                        onClick={(event) => {
                          if ((event.target as Element).closest("a[href]") === null) return;
                          setDrawer(false);
                          toView(event);
                        }}
                      >
                        <Sidebar space={space} shelfOpen={shelf} onShelf={setShelf} />
                      </div>
                    </Dialog>
                  </Modal>
                </ModalOverlay>
                {shown === "settings" ? (
                  <SettingsWindow section={settings ?? ""} />
                ) : shown === "routine" && routine !== undefined ? (
                  <RoutineAt routineRef={routine} />
                ) : shown === "project" && project !== undefined ? (
                  <ProjectAt id={project} />
                ) : shown === "new-routine" && state.space !== undefined ? (
                  <NewRoutineWindow
                    space={space}
                    place={"project" in here ? here.project : undefined}
                  />
                ) : null}
                <Toast
                  toast={ended ? withoutAction(toast) : toast}
                  onDone={done}
                  handle={toastHandle}
                />
                <Sheet isOpen={sheet} onOpenChange={setSheet} />
                <Tips />
              </div>
            </Going.Provider>
          </SheetContext.Provider>
        </Tasks>
      </PanelContext>
    </ToastContext.Provider>
  );
}

/** How long a restart for an update may keep the service away before the page calls it not running. */
const RESTART_MS = 120_000;

/**
 * The service does not answer. While an update the page saw runs, that is its restart, said calmly;
 * past the restart's time, or with no update, it is the alarm.
 */
function OfflineBar() {
  const t = useT();
  const updates = useUpdates(useMachine().api);
  const updatingNow = updating(updates.view) || updates.pressed !== undefined;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!updatingNow) return;
    const timer = setTimeout(() => {
      setLate(true);
    }, RESTART_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [updatingNow]);
  if (updatingNow && !late) {
    return (
      <div className={styles.bar} role="status" data-part="restarting">
        <span>{t("app.restarting")}</span>
      </div>
    );
  }
  return (
    <div className={styles.bar} data-tone="late" role="status">
      <span>{t("app.offline")}</span>
      {/* The window signs in again: a service that moved to another port is found. */}
      {desktop === undefined ? null : (
        <button
          type="button"
          onClick={() => {
            desktop?.signIn();
          }}
        >
          {t("app.reconnect")}
        </button>
      )}
    </div>
  );
}

/** The page's build is no longer the service's: what brings it in line, as About says it too. */
function StaleBar() {
  const way = staleWay(useT());
  return (
    <div className={styles.bar} role="status" data-part="stale">
      <span>{way.said}</span>
      <button type="button" onClick={way.run}>
        {way.action}
      </button>
    </div>
  );
}
