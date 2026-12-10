// The side panel: tasks a person keeps beside the list, each a tab, one shown. It stands at the
// page's end with its tabs in the title bar, its width the person's (dragged at its divider), until
// the list would have less than its own room: then it takes the main view's place, as it does when
// maximised.
// Only the shown tab's thing is drawn, and a view's, out of sight, so it comes back as it was left:
// also while the panel is hidden.
// What is typed in a task is kept for the task (unsent.ts), so a tab that goes and comes back finds
// it. It never animates its width; what it shows fades in.
//
// The tabs are text, the shown one in ink over the accent's line. Arrows move between them, Enter
// shows one, Delete closes it, and its menu (a right click, Shift+F10) offers Open as a window (or
// in the main view), Close and Close the others. A middle click closes. Escape in the panel, with
// nothing of its own to close, gives the focus back to the main view: to the thing's row there,
// else the list, else the view itself.
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefCallback,
} from "react";
import { classes } from "../app/css.ts";
import { ContextMenu, useRowMenu } from "../app/ContextMenu.tsx";
import { Separator, useEdgeDrag } from "../app/Edge.tsx";
import { CrossIcon, NarrowIcon, PanelIcon, WideIcon } from "../app/Icons.tsx";
import shellCss from "../app/Shell.module.css";
import { useKeyed } from "../app/StartGroup.tsx";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { Button } from "react-aria-components";
import { useProjectWindow } from "../app/project-link.tsx";
import { SIDEBAR_LEAST } from "../app/SidebarEdge.tsx";
import { useViewportWidth } from "../app/viewport.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { isMac } from "../keys/keymap.ts";
import { reachList } from "../list/reach.ts";
import { useRoutineWindow } from "../routine/address.ts";
import { useLive } from "../store/hooks.ts";
import { useShownTask } from "../task/Tasks.tsx";
import { windowShown } from "../window/address.ts";
import {
  InPanel,
  PanelFocus,
  type Item,
  type Panel,
  type PanelFrom,
  type PanelMode,
} from "./context.ts";
import css from "./Panel.module.css";
import { KINDS, liveKind, plainMark } from "./kinds.tsx";
import {
  LIST_LEAST,
  PANEL_LEAST,
  PANEL_USUAL,
  usePanelState,
  usePanelWidth,
  type PanelMoves,
  type PanelState,
  type PanelTab,
} from "./state.ts";

const styles = classes(css, [
  "panel",
  "edge",
  "head",
  "strip",
  "tab",
  "name",
  "close",
  "line",
  "body",
  "pane",
  "empty",
]);
const shell = classes(shellCss, ["startButton"]);

/** What a hidden tab's body reads of its thing: its tab shows the shown one's only. */
const ignore = (): void => undefined;

/** Where the panel stands in a page `viewport` wide, and how wide it is beside the main view. */
export function panelLayout(
  state: Pick<PanelState, "open" | "wide">,
  viewport: number,
  menuShown: boolean,
  kept: number,
): { readonly mode: PanelMode; readonly width: number; readonly most: number } {
  // The side menu gives way first, down to its least.
  const most = Math.max(PANEL_LEAST, viewport - (menuShown ? SIDEBAR_LEAST : 0) - LIST_LEAST);
  const width = Math.min(most, Math.max(PANEL_LEAST, kept));
  if (!state.open) return { mode: "hidden", width, most };
  const fits = viewport - (menuShown ? SIDEBAR_LEAST : 0) - PANEL_LEAST >= LIST_LEAST;
  return { mode: state.wide || !fits ? "cover" : "beside", width, most };
}

/** The panel of `space`, for the shell to hold and every way of opening to ask. */
export function usePanelHost(
  space: string,
  menuShown: boolean,
): Panel & {
  readonly most: number;
  /** The window has room for the panel beside the list. */
  readonly fits: boolean;
  readonly resize: (width: number, keep: boolean) => void;
  /** Counts each toMain, with the tab it names. */
  readonly mainAsked: { readonly n: number; readonly from?: PanelFrom | undefined };
} {
  const { live } = useContext(Session);
  const [state, keptMoves] = usePanelState(space);
  const [kept, keep] = usePanelWidth();
  // A drag shows its width at once and keeps it when let go.
  const [held, setHeld] = useState<number | undefined>(undefined);
  const viewport = useViewportWidth();
  const fits =
    panelLayout({ open: true, wide: false }, viewport, menuShown, kept).mode === "beside";
  // Put away while the window is too narrow for it beside the list: back once there is room. A page
  // that loads too narrow starts with it away.
  const [away, setAway] = useState(!fits);
  if (away && fits) setAway(false);
  const { mode, width, most } = panelLayout(
    { open: state.open && !away, wide: state.wide },
    viewport,
    menuShown,
    held ?? kept,
  );
  const [pulse, setPulse] = useState(0);
  const [focusAsked, setFocusAsked] = useState(0);
  const covers = state.wide || !fits;
  // Whatever opens the panel brings it back.
  const moves = useMemo<PanelMoves>(
    () => ({
      ...keptMoves,
      add: (tab) => {
        setAway(false);
        keptMoves.add(tab);
      },
      setOpen: (open) => {
        setAway(false);
        keptMoves.setOpen(open);
      },
    }),
    [keptMoves],
  );
  const leave = useCallback(() => {
    if (mode !== "cover") return;
    if (state.wide) keptMoves.setWide(false);
    if (!fits) setAway(true);
  }, [mode, state.wide, fits, keptMoves]);
  // The main view went elsewhere (a link in the panel to a screen, Back): it is given back.
  const path = useRouterState({ select: (s) => s.location.pathname });
  const seen = useRef(path);
  useEffect(() => {
    if (seen.current === path) return;
    seen.current = path;
    leave();
  }, [path, leave]);
  // A tab's thing that became another kind (a task a routine, or back) shows as that kind, also
  // when it changed while its tab was not shown, or the page was away.
  const rows = useLive();
  const t = useT();
  useEffect(() => {
    for (const tab of state.tabs) {
      const kind = liveKind(rows, tab, t);
      if (kind !== tab.kind) keptMoves.change(tab.ref, { kind, pen: tab.pen });
    }
  }, [rows, state.tabs, keptMoves, t]);
  const [mainAsked, setMainAsked] = useState<{
    readonly n: number;
    readonly from?: PanelFrom | undefined;
  }>({
    n: 0,
  });
  const toMain = useCallback(
    (from?: PanelFrom) => {
      leave();
      setMainAsked(({ n }) => ({ n: n + 1, from }));
    },
    [leave],
  );
  const open = useCallback<Panel["open"]>(
    ({ kind, ref, title, from, pen, owner }, focus) => {
      const found = KINDS[kind].find(live.getState(), ref, t);
      moves.add({ kind, ref, title: title ?? found?.title ?? ref, from, pen, owner });
      // A panel in the main view's place hides the list: the person goes in with the task.
      if (focus || covers) setFocusAsked((n) => n + 1);
    },
    [live, moves, covers, t],
  );
  const reveal = useCallback(() => {
    setPulse((n) => n + 1);
    setFocusAsked((n) => n + 1);
  }, []);
  const enter = useCallback(() => {
    setFocusAsked((n) => n + 1);
  }, []);
  const resize = useCallback(
    (to: number, done: boolean) => {
      if (done) {
        setHeld(undefined);
        keep(to);
      } else setHeld(to);
    },
    [keep],
  );
  return useMemo(
    () => ({
      state,
      moves,
      mode,
      width,
      most,
      open,
      reveal,
      enter,
      leave,
      toMain,
      pulse,
      focusAsked,
      mainAsked,
      fits,
      resize,
    }),
    [
      state,
      moves,
      mode,
      width,
      most,
      open,
      reveal,
      enter,
      leave,
      toMain,
      pulse,
      focusAsked,
      mainAsked,
      fits,
      resize,
    ],
  );
}

/**
 * Takes a tab's thing out of the panel to where its kind opens outside it, a window over the page
 * or the main view, and shows the tab it was opened from again.
 */
function useOutside(host: ReturnType<typeof usePanelHost>): (tab: PanelTab) => void {
  const { actions } = useShownTask();
  const windows = { routine: useRoutineWindow(), project: useProjectWindow() };
  const router = useRouter();
  const { live } = useContext(Session);
  return (tab) => {
    const out = KINDS[tab.kind].outside;
    if (out === undefined) return;
    host.moves.close(tab.ref);
    if (tab.from !== undefined) host.moves.show(tab.from);
    if ("main" in out) {
      void router.navigate({ href: out.main(live.spaceId ?? "", tab.ref) }).then(() => {
        host.toMain();
      });
    } else if (out.window === "task") actions.show(tab, "window");
    else windows[out.window].open(tab.ref, "window");
  };
}

/** The panel as the shell lays it out: nothing while it is hidden. */
export function SidePanel({ host }: { readonly host: ReturnType<typeof usePanelHost> }) {
  const t = useT();
  const { state, mode } = host;
  const body = useRef<HTMLDivElement>(null);
  const drag = useEdgeDrag({
    width: host.width,
    onMove: (from, dx) => {
      const to = Math.min(host.most, Math.max(PANEL_LEAST, from - dx));
      host.resize(to, false);
      return to;
    },
    onEnd: (to) => {
      host.resize(to ?? host.width, to !== undefined);
    },
    onReset: () => {
      host.resize(PANEL_USUAL, true);
    },
  });
  const shown = state.tabs.find((tab) => tab.ref === state.shown);
  const shownKey = shown === undefined ? undefined : `${shown.kind}:${shown.ref}`;
  // What the shown tab's body read of its thing: its tab shows that over the live rows.
  const [read, setRead] = useState<{ readonly key: string; readonly item: Item | undefined }>();
  const onRead = useCallback(
    (item: Item | undefined) => {
      if (shownKey !== undefined) setRead({ key: shownKey, item });
    },
    [shownKey],
  );
  const shownItem = read?.key === shownKey ? read?.item : undefined;
  const { live } = useContext(Session);
  const now = useRef({ shown, shownItem });
  now.current = { shown, shownItem };
  // Back in the main view, after the render that shows it: the focus on the thing's row there, else
  // the list, else the view.
  const backed = useRef(0);
  useEffect(() => {
    if (host.mainAsked.n === backed.current) return;
    backed.current = host.mainAsked.n;
    const { tab, item } = host.mainAsked.from ?? {
      tab: now.current.shown,
      item: now.current.shownItem,
    };
    const thing = item ?? (tab && KINDS[tab.kind].find(live.getState(), tab.ref, t));
    if (tab !== undefined && KINDS[tab.kind].toRow?.(tab.ref, thing) === true) return;
    if (!reachList()) document.getElementById("main")?.focus({ preventScroll: true });
  }, [host.mainAsked, live, t]);
  // Where the focus starts in each tab's body, as the body names it.
  const starts = useRef(new Map<string, HTMLElement>());
  const startOf = useMemo(() => {
    const made = new Map<string, RefCallback<HTMLElement>>();
    return (key: string): RefCallback<HTMLElement> => {
      let start = made.get(key);
      if (start === undefined) {
        start = (element) => {
          if (element === null) {
            starts.current.delete(key);
            return;
          }
          starts.current.set(key, element);
          // Drawn after the ask, it takes the focus from its pane, which held it meanwhile.
          if (document.activeElement === element.closest("[data-pane]")) {
            element.focus({ preventScroll: true });
          }
        };
        made.set(key, start);
      }
      return start;
    };
  }, []);
  // Asked for the focus: the shown tab's start takes it, else its pane until the start is drawn,
  // else the panel; a part that took it as it came (the pen of a page just made) keeps it. Not
  // while a window stands over the page, which makes the panel inert: once it has closed.
  const answered = useRef(0);
  const windowOpen = useRouterState({ select: (s) => windowShown(s.location) !== undefined });
  useEffect(() => {
    if (host.focusAsked === answered.current || windowOpen) return;
    answered.current = host.focusAsked;
    const within = body.current?.querySelector<HTMLElement>(":scope > [data-pane]") ?? body.current;
    const active = document.activeElement;
    if (within === null || (within.contains(active) && active !== within)) return;
    const tab = now.current.shown;
    const start = tab === undefined ? undefined : starts.current.get(`${tab.kind}:${tab.ref}`);
    (start ?? within).focus({ preventScroll: true });
  }, [host.focusAsked, windowOpen]);
  const outside = useOutside(host);
  const hidden = mode === "hidden";
  // The shown tab's body, and those of the kinds kept drawn, each in its own pane. A hidden panel
  // keeps those kinds drawn out of sight, as a hidden tab does.
  const drawn = state.tabs.filter(
    (tab) => (!hidden && tab === shown) || KINDS[tab.kind].kept === true,
  );
  if (hidden && drawn.length === 0) return null;
  return (
    <aside
      className={styles.panel}
      inert={hidden}
      data-panel={hidden ? undefined : mode}
      data-hidden={hidden || undefined}
      style={hidden ? { width: host.width } : undefined}
      aria-label={t("panel.label")}
      onKeyDown={(event) => {
        // Escape with nothing of the panel's own to close: back to the main view, which the panel
        // gives back first when it stands in its place.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        host.toMain();
      }}
    >
      {mode === "beside" ? (
        <Separator
          className={styles.edge}
          data-side="start"
          label={t("panel.width")}
          tip={t("panel.widthTip")}
          least={PANEL_LEAST}
          most={host.most}
          now={host.width}
          less={host.width + 40}
          more={host.width - 40}
          onKey={(to) => {
            host.resize(Math.min(host.most, Math.max(PANEL_LEAST, to)), true);
          }}
          {...drag}
        />
      ) : null}
      <div className={styles.head}>
        <Tabs host={host} shownItem={shownItem} />
      </div>
      <div
        ref={body}
        className={styles.body}
        role="tabpanel"
        tabIndex={-1}
        aria-label={shown?.title ?? t("panel.label")}
        data-part="panel-body"
      >
        {shown === undefined && !hidden ? (
          <p className={styles.empty} data-part="panel-empty">
            {t("panel.empty", { mod: isMac() ? "⌘" : "Ctrl" })}
          </p>
        ) : null}
        {drawn.map((tab) => {
          const Body = KINDS[tab.kind].Body;
          const here = tab === shown;
          const key = `${tab.kind}:${tab.ref}`;
          return (
            <div
              key={key}
              className={styles.pane}
              tabIndex={-1}
              data-pane={here ? "" : undefined}
              inert={!here}
            >
              <InPanel value={tab}>
                <PanelFocus value={startOf(key)}>
                  <Body
                    tab={tab}
                    onRead={here ? onRead : ignore}
                    out={() => {
                      outside(tab);
                    }}
                  />
                </PanelFocus>
              </InPanel>
            </div>
          );
        })}
      </div>
    </aside>
  );
}

/** The strip of tabs: one line, scrolled sideways when they do not fit. */
function Tabs({
  host,
  shownItem,
}: {
  readonly host: ReturnType<typeof usePanelHost>;
  readonly shownItem: Item | undefined;
}) {
  const t = useT();
  const { state, moves } = host;
  const strip = useRef<HTMLDivElement>(null);
  if (state.tabs.length === 0) return null;
  const focusTab = (ref: string | undefined) => {
    if (ref === undefined) return;
    requestAnimationFrame(() => {
      strip.current
        ?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(ref)}"] [role="tab"]`)
        ?.focus();
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, tab: PanelTab, close: () => void) => {
    const at = state.tabs.findIndex((t) => t.ref === tab.ref);
    const to =
      event.key === "ArrowRight"
        ? state.tabs[(at + 1) % state.tabs.length]
        : event.key === "ArrowLeft"
          ? state.tabs[(at - 1 + state.tabs.length) % state.tabs.length]
          : event.key === "Home"
            ? state.tabs[0]
            : event.key === "End"
              ? state.tabs.at(-1)
              : undefined;
    if (to !== undefined) {
      event.preventDefault();
      focusTab(to.ref);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      // The focus stays in the strip, so several tabs close in a row; after the last, as Close.
      const next = state.tabs[at + 1] ?? state.tabs[at - 1];
      if (next === undefined) {
        close();
        return;
      }
      moves.close(tab.ref);
      focusTab(next.ref);
    }
  };
  return (
    <div
      ref={strip}
      className={styles.strip}
      role="tablist"
      aria-label={t("panel.tabs")}
      data-part="panel-tabs"
    >
      {state.tabs.map((tab) => (
        <Tab
          key={`${tab.kind}:${tab.ref}`}
          tab={tab}
          shown={tab.ref === state.shown}
          read={tab.ref === state.shown ? shownItem : undefined}
          pulse={tab.ref === state.shown ? host.pulse : 0}
          host={host}
          onKeyDown={onKeyDown}
        />
      ))}
    </div>
  );
}

function Tab({
  tab,
  shown,
  read,
  pulse,
  host,
  onKeyDown,
}: {
  readonly tab: PanelTab;
  readonly shown: boolean;
  /** The shown tab's thing as its body read it. */
  readonly read: Item | undefined;
  readonly pulse: number;
  readonly host: ReturnType<typeof usePanelHost>;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>, tab: PanelTab, close: () => void) => void;
}) {
  const t = useT();
  const live = useLive();
  const { moves } = host;
  const kind = KINDS[tab.kind];
  const inLive = useMemo(() => kind.find(live, tab.ref, t), [kind, live, tab.ref, t]);
  const item = read ?? inLive;
  const title = item?.title ?? tab.title;
  // A title changed since the tab was made is the tab's from now on.
  useEffect(() => {
    if (item !== undefined) moves.rename(tab.ref, item.title);
  }, [item?.title, moves, tab.ref]);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRowMenu(button);
  // The shown tab, its close mark included, in sight in the strip: when it is shown, at each answer
  // to a row's click, and when the strip narrows.
  useEffect(() => {
    const own = box.current;
    const strip = own?.parentElement;
    if (!shown || own == null || strip == null) return;
    const watch = new ResizeObserver(() => {
      own.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    watch.observe(strip);
    return () => {
      watch.disconnect();
    };
  }, [shown, pulse]);
  const outside = useOutside(host);
  // As a window's Close: the focus goes back to the main view. A middle click takes it there only
  // from the panel, or from nowhere.
  const close = (here: boolean) => {
    const active = document.activeElement;
    const inside =
      here ||
      active === null ||
      active === document.body ||
      button.current?.closest("aside")?.contains(active) === true;
    moves.close(tab.ref);
    if (!inside) return;
    // Standing in the main view's place, the panel keeps the focus while a tab is left, and gives
    // the main view back with the last.
    if (host.mode === "cover" && host.state.tabs.length > 1) host.enter();
    else host.toMain({ tab, item });
  };
  return (
    <div
      ref={box}
      className={styles.tab}
      // In the title bar a middle click on any part of the tab is the tab's, not the window's.
      data-surface=""
      data-tab={tab.ref}
      data-shown={shown || undefined}
      data-part="panel-tab"
      {...menu.rowProps}
      onKeyDown={(event) => {
        menu.rowProps.onKeyDown(event);
        if (!event.defaultPrevented) {
          onKeyDown(event, tab, () => {
            close(true);
          });
        }
      }}
      onAuxClick={(event) => {
        // The middle button closes, as a browser's tab does.
        if (event.button !== 1) return;
        event.preventDefault();
        close(false);
      }}
    >
      <button
        ref={button}
        type="button"
        role="tab"
        aria-selected={shown}
        tabIndex={shown ? 0 : -1}
        data-tip={title}
        onClick={() => {
          moves.show(tab.ref);
        }}
      >
        {item?.mark ?? KINDS[tab.kind].mark ?? plainMark}
        <span className={styles.name} dir="auto">
          {title}
        </span>
      </button>
      <button
        type="button"
        className={styles.close}
        tabIndex={-1}
        aria-label={t("panel.closeTab", { title })}
        data-tip={t("panel.close")}
        data-part="panel-tab-close"
        onClick={() => {
          close(true);
        }}
      >
        <CrossIcon />
      </button>
      {/* The accent's line under the shown tab, drawn again for each answer to a click. */}
      {shown ? (
        <span key={pulse} className={styles.line} data-pulse={pulse > 0 || undefined} />
      ) : null}
      {menu.at === undefined ? null : (
        <ContextMenu
          at={menu.at}
          home={button}
          label={title}
          onClose={menu.close}
          entries={[
            ...(kind.outside === undefined
              ? []
              : ([
                  {
                    kind: "action",
                    id: "out",
                    text: t("main" in kind.outside ? "panel.toMain" : "panel.undock"),
                    part: "main" in kind.outside ? "menu-main" : "menu-window",
                    run: () => {
                      outside(tab);
                    },
                  },
                  { kind: "line" },
                ] as const)),
            {
              kind: "action",
              id: "close",
              text: t("panel.close"),
              part: "menu-close",
              run: () => {
                close(true);
              },
            },
            {
              kind: "action",
              id: "others",
              text: t("panel.closeOthers"),
              part: "menu-close-others",
              run: () => {
                moves.closeOthers(tab.ref);
              },
            },
          ]}
        />
      )}
    </div>
  );
}

/**
 * The panel's buttons at the top bar's end: the panel's own, always, and "the whole view" beside it
 * while the panel shows something. Each says its key.
 */
export function PanelButtons({
  host,
  onToggle,
}: {
  readonly host: ReturnType<typeof usePanelHost>;
  readonly onToggle: () => void;
}) {
  const t = useT();
  const keyed = useKeyed();
  const { state, mode, moves } = host;
  const open = mode !== "hidden";
  const toggle = keyed("panel", t(open ? "panel.hide" : "panel.show"));
  const wide = keyed("panel-wide", t(state.wide ? "panel.narrow" : "panel.wide"));
  return (
    <>
      {/* Where the panel cannot stand beside the list it is the whole view already. */}
      {open && state.tabs.length > 0 && host.fits ? (
        <Button
          className={shell.startButton}
          data-part="panel-wide"
          aria-label={t(state.wide ? "panel.narrow" : "panel.wide")}
          aria-pressed={state.wide}
          aria-keyshortcuts={wide.aria}
          data-tip={wide.tip}
          onPress={() => {
            moves.setWide(!state.wide);
          }}
        >
          {state.wide ? <NarrowIcon /> : <WideIcon />}
        </Button>
      ) : null}
      <Button
        className={shell.startButton}
        data-part="panel-toggle"
        aria-label={t("panel.label")}
        aria-expanded={open}
        aria-keyshortcuts={toggle.aria}
        data-tip={toggle.tip}
        onPress={onToggle}
      >
        <PanelIcon />
      </Button>
    </>
  );
}
