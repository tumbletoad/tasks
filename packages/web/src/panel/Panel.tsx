// The side panel: tasks a person keeps beside the list, each a tab, one shown. It stands at the
// page's end with its tabs in the title bar and takes half the room the side menu leaves, or the
// share the person dragged its divider to, until the list would have less than its own room: then
// it takes the main view's place, as it does when maximised.
// Only the shown tab's thing is drawn, and a view's, out of sight, so it comes back as it was left:
// also while the panel is hidden. A tab drawn again comes back where it was scrolled to.
// What is typed in a task is kept for the task (unsent.ts), so a tab that goes and comes back finds
// it. It never animates its width; what it shows fades in.
//
// The tabs are text, the shown one in ink over the accent's line. Arrows move between them, Enter
// shows one, Delete closes it, and its menu (a right click, Shift+F10) offers Open as a window (or
// in the main view), Close and Close the others. A middle click closes. A tab dragged along the row,
// or moved with the command key, Shift and an arrow, takes its place there. Escape in the panel, with
// nothing of its own to close, goes back where the shown tab was opened from: the tab whose link
// opened it while that is open, else the main view; there the focus goes to the thing's row, else the
// list, else the tab or the view itself. Closing a tab goes back the same way.
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefCallback,
  type RefObject,
} from "react";
import { classes } from "../app/css.ts";
import { ContextMenu, useRowMenu } from "../app/ContextMenu.tsx";
import { Separator, useEdgeDrag } from "../app/Edge.tsx";
import { CrossIcon, NarrowIcon, PanelIcon, WideIcon } from "../app/Icons.tsx";
import shellCss from "../app/Shell.module.css";
import { useKeyed } from "../app/StartGroup.tsx";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { Button } from "react-aria-components";
import { createPortal } from "react-dom";
import { useProjectWindow } from "../app/project-link.tsx";
import { SIDEBAR_LEAST } from "../app/SidebarEdge.tsx";
import { usePageWidth } from "../app/viewport.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { commandHeld, isMac } from "../keys/keymap.ts";
import { inPanel, reachList } from "../list/reach.ts";
import { useRoutineWindow } from "../routine/address.ts";
import { useLive } from "../store/hooks.ts";
import { useShownTask } from "../task/Tasks.tsx";
import { moveWith } from "../theme/motion.ts";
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
  usePanelShare,
  usePanelState,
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

/** How near half, in CSS pixels, a dragged divider lands on it. */
const SNAP = 8;

/**
 * Where the panel stands in a page `page` wide beside a side menu `menu` wide (0 when there is
 * none), and how wide it is beside the main view: `share` of the room the menu leaves, half when
 * there is none. `half` is that room's exact half while it is within the bounds.
 */
export function panelLayout(
  state: Pick<PanelState, "open" | "wide">,
  page: number,
  menu: number,
  share: number | undefined,
): {
  readonly mode: PanelMode;
  readonly width: number;
  readonly most: number;
  readonly half: number | undefined;
} {
  const room = page - menu;
  // The side menu gives way first, down to its least.
  const least = page - (menu > 0 ? SIDEBAR_LEAST : 0);
  const most = Math.max(PANEL_LEAST, least - LIST_LEAST);
  const within = (width: number) => Math.min(most, Math.max(PANEL_LEAST, Math.round(width)));
  // Half of what the menu leaves once it has given way for two halves of the list's least.
  const giving = menu > 0 ? Math.min(menu, Math.max(SIDEBAR_LEAST, page - 2 * LIST_LEAST)) : 0;
  const exact = Math.floor((page - giving) / 2);
  const half = within(exact) === exact ? exact : undefined;
  const width = within(share === undefined ? exact : room * share);
  if (!state.open) return { mode: "hidden", width, most, half };
  const fits = least - PANEL_LEAST >= LIST_LEAST;
  return { mode: state.wide || !fits ? "cover" : "beside", width, most, half };
}

/** The panel of `space`, for the shell to hold and every way of opening to ask. */
export function usePanelHost(
  space: string,
  menu: number,
): Panel & {
  readonly most: number;
  /** Half the room, where the divider snaps; none when that is out of bounds. */
  readonly half: number | undefined;
  /** The window has room for the panel beside the list. */
  readonly fits: boolean;
  /** Shows the panel `width` wide, or half for none; `keep` keeps it as the person's share. */
  readonly resize: (width: number | undefined, keep: boolean) => void;
  /**
   * Leaves a tab, `from`'s or the shown one: to the tab it was opened from while that is open, else
   * to the main view, as toMain.
   */
  readonly back: (from?: PanelFrom) => void;
  /** Counts each way back, with the tab it names and the tab it goes to; none: the main view. */
  readonly mainAsked: BackAsked;
} {
  const { live } = useContext(Session);
  const [state, keptMoves] = usePanelState(space);
  const [share, keep] = usePanelShare();
  // A drag shows its width at once and keeps it when let go.
  const [held, setHeld] = useState<number | undefined>(undefined);
  const page = usePageWidth();
  const fits = panelLayout({ open: true, wide: false }, page, menu, share).mode === "beside";
  // Put away while the window is too narrow for it beside the list: back once there is room. A page
  // that loads too narrow starts with it away.
  const [away, setAway] = useState(!fits);
  if (away && fits) setAway(false);
  const layout = panelLayout({ open: state.open && !away, wide: state.wide }, page, menu, share);
  const { mode, most, half } = layout;
  const width = held ?? layout.width;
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
  const [mainAsked, setMainAsked] = useState<BackAsked>({ n: 0 });
  const toMain = useCallback(
    (from?: PanelFrom) => {
      leave();
      setMainAsked(({ n }) => ({ n: n + 1, from }));
    },
    [leave],
  );
  const back = useCallback(
    (from?: PanelFrom) => {
      const tab = from?.tab ?? state.tabs.find((t) => t.ref === state.shown);
      const opener = openerOf(state, tab);
      if (tab === undefined || opener === undefined) {
        toMain(from);
        return;
      }
      keptMoves.show(opener.ref);
      setMainAsked(({ n }) => ({ n: n + 1, from: from ?? { tab, item: undefined }, into: opener }));
    },
    [state, keptMoves, toMain],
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
    (to: number | undefined, done: boolean) => {
      if (!done) {
        setHeld(to);
        return;
      }
      setHeld(undefined);
      // Half is no share of the person's: it stays exact in a window of any width.
      keep(to === undefined || to === half ? undefined : to / (page - menu));
    },
    [keep, half, page, menu],
  );
  return useMemo(
    () => ({
      state,
      moves,
      mode,
      width,
      most,
      half,
      open,
      reveal,
      enter,
      leave,
      toMain,
      back,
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
      half,
      open,
      reveal,
      enter,
      leave,
      toMain,
      back,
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

/** The open tab whose link opened `tab`. */
const openerOf = (state: PanelState, tab: PanelTab | undefined): PanelTab | undefined =>
  state.tabs.find((t) => t.ref === tab?.from && t.ref !== tab.ref);

/** A way back from a tab, and the tab it goes to; none: the main view. */
interface BackAsked {
  readonly n: number;
  readonly from?: PanelFrom | undefined;
  readonly into?: PanelTab | undefined;
}

/**
 * Escape with nothing of the panel's own to close: back to the tab the shown one was opened from, or
 * to the main view, which the panel gives back first when it stands in its place. `item` is the
 * shown tab's thing as its body read it: a finished task is in no live row.
 */
function backOnEscape(
  event: KeyboardEvent<HTMLElement>,
  host: ReturnType<typeof usePanelHost>,
  item: Item | undefined,
) {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  event.preventDefault();
  const tab = host.state.tabs.find((t) => t.ref === host.state.shown);
  host.back(tab === undefined ? undefined : { tab, item });
}

/** The panel as the shell lays it out: nothing while it is hidden. */
export function SidePanel({
  host,
  tabsAt,
}: {
  readonly host: ReturnType<typeof usePanelHost>;
  /** Where its row of tabs goes in the page: in the title bar's order, after the field. */
  readonly tabsAt: HTMLElement | null;
}) {
  const t = useT();
  const { state, mode } = host;
  const body = useRef<HTMLDivElement>(null);
  const drag = useEdgeDrag({
    width: host.width,
    onMove: (from, dx) => {
      const to = Math.min(host.most, Math.max(PANEL_LEAST, from - dx));
      const at = host.half !== undefined && Math.abs(to - host.half) <= SNAP ? host.half : to;
      host.resize(at, false);
      return at;
    },
    onEnd: (to) => {
      host.resize(to, to !== undefined);
    },
    onReset: () => {
      host.resize(undefined, true);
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
  // Back in the tab or the main view, after the render that shows it: the focus on the thing's row
  // there, else the list, else the tab's start or the view.
  const backed = useRef(0);
  const { enter } = host;
  useEffect(() => {
    if (host.mainAsked.n === backed.current) return;
    backed.current = host.mainAsked.n;
    const { from, into } = host.mainAsked;
    const { tab, item } = from ?? { tab: now.current.shown, item: now.current.shownItem };
    const thing = item ?? (tab && KINDS[tab.kind].find(live.getState(), tab.ref, t));
    const pane =
      into === undefined
        ? document.getElementById("main")
        : body.current?.querySelector<HTMLElement>(":scope > [data-pane]");
    if (pane == null) return;
    if (tab !== undefined && KINDS[tab.kind].toRow?.(tab.ref, thing, pane) === true) return;
    if (into !== undefined) enter();
    else if (!reachList(pane)) pane.focus({ preventScroll: true });
  }, [host.mainAsked, live, t, enter]);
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
  // Where each open tab's window was scrolled to, so a tab drawn again when it is shown comes back
  // there; a kind kept drawn keeps its own. Not while it is being scrolled back.
  const scrolled = useRef(new Map<string, number>());
  const restoring = useRef<string | undefined>(undefined);
  const open = state.tabs.map((tab) => `${tab.kind}:${tab.ref}`).join("\n");
  useEffect(() => {
    const keys = new Set(open.split("\n"));
    for (const key of scrolled.current.keys()) if (!keys.has(key)) scrolled.current.delete(key);
  }, [open]);
  useLayoutEffect(() => {
    const tab = now.current.shown;
    if (tab === undefined || hidden || KINDS[tab.kind].kept === true) return;
    const key = `${tab.kind}:${tab.ref}`;
    const top = scrolled.current.get(key);
    const pane = body.current?.querySelector<HTMLElement>(":scope > [data-pane]");
    if (top === undefined || top === 0 || pane === null || pane === undefined) return;
    restoring.current = key;
    const stop = scrollBack(pane, top, () => {
      restoring.current = undefined;
    });
    return stop;
  }, [shownKey, hidden]);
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
        backOnEscape(event, host, shownItem);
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
            const at = Math.min(host.most, Math.max(PANEL_LEAST, to));
            // A step the bounds stop changes nothing, and keeps the person's share as it was.
            if (at !== host.width) host.resize(at, true);
          }}
          {...drag}
        />
      ) : null}
      {tabsAt === null || hidden
        ? null
        : createPortal(
            <div className={styles.head} data-panel={mode}>
              <Tabs host={host} shownItem={shownItem} />
            </div>,
            tabsAt,
          )}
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
              onScrollCapture={(event) => {
                const at = event.target;
                if (!here || restoring.current === key || !(at instanceof HTMLElement)) return;
                // In the panel only the window's main column scrolls.
                if (at.dataset["part"] === "window-main") scrolled.current.set(key, at.scrollTop);
              }}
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

/** What the person does to scroll or move on their own, which ends a scroll back. */
const OWN_MOVES = ["wheel", "pointerdown", "keydown", "touchstart"] as const;

/**
 * Scrolls the window in `pane` back to `top` as soon as it is that long: its words and pictures may
 * arrive after it is drawn. The person's own wheel, press or key ends it, as does the returned stop.
 */
function scrollBack(pane: HTMLElement, top: number, done: () => void): () => void {
  const grows = new ResizeObserver(() => {
    if (reached()) stop();
  });
  const arrives = new MutationObserver(() => {
    if (reached()) stop();
  });
  function reached(): boolean {
    const main = pane.querySelector<HTMLElement>('[data-part="window-main"]');
    if (main === null) return false;
    for (const child of main.children) grows.observe(child);
    main.scrollTop = top;
    return main.scrollTop >= top - 1;
  }
  function stop(): void {
    grows.disconnect();
    arrives.disconnect();
    for (const type of OWN_MOVES) pane.removeEventListener(type, stop, true);
    done();
  }
  if (reached()) {
    stop();
    return stop;
  }
  arrives.observe(pane, { childList: true, subtree: true });
  for (const type of OWN_MOVES) pane.addEventListener(type, stop, true);
  return stop;
}

/** How far, in CSS pixels, a pressed tab moves before it is dragged. */
const DRAG_FROM = 4;

/** A tab pressed by a mouse or a pen, which a move along the row turns into a drag. */
interface Press {
  readonly ref: string;
  readonly pointer: number;
  readonly x: number;
  /** The tabs' boxes as they stood at the press, in the row's order. */
  readonly boxes: readonly DOMRect[];
  readonly at: number;
  /** The row's gap between two tabs. */
  readonly gap: number;
  /** What the drag shows: how far the tab is from its place, and the place it would take. */
  drag?: Drag | undefined;
}

interface Drag {
  readonly ref: string;
  readonly from: number;
  readonly to: number;
  readonly dx: number;
  /** How far the tabs it passes move aside: its width and the gap. */
  readonly step: number;
}

/**
 * A tab dragged along the row follows the pointer within it, the tabs it passes make room, and it
 * takes the place where it is let go. A press that does not move is a click.
 */
function useTabDrag(
  strip: RefObject<HTMLDivElement | null>,
  tabs: readonly PanelTab[],
  move: PanelMoves["move"],
) {
  const press = useRef<Press | undefined>(undefined);
  const [drag, setDrag] = useState<Drag | undefined>(undefined);
  // The click that ends a drag, which the tab's button would take as a click of its own.
  const dragged = useRef(false);
  const end = (event: PointerEvent<HTMLElement>, drop: boolean) => {
    const held = press.current;
    if (held?.pointer !== event.pointerId) return;
    press.current = undefined;
    const now = held.drag;
    if (now === undefined) return;
    moveWith(
      strip.current,
      () => {
        if (drop) move(now.ref, now.to);
        setDrag(undefined);
      },
      "x",
    );
    // Moved in the page, the tab gets its focus back as if by a key: a ring a mouse never shows.
    const active = document.activeElement;
    if (active instanceof HTMLElement && event.currentTarget.contains(active)) {
      active.blur();
      active.focus({ preventScroll: true, focusVisible: false });
    }
  };
  const handlers = (ref: string) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      dragged.current = false;
      // A finger on the row scrolls it.
      if (event.button !== 0 || event.pointerType === "touch") return;
      const row = strip.current;
      if (row === null) return;
      const gap = parseFloat(getComputedStyle(row).columnGap);
      press.current = {
        ref,
        pointer: event.pointerId,
        x: event.clientX,
        boxes: Array.from(row.querySelectorAll(":scope > [data-tab]"), (tab) =>
          tab.getBoundingClientRect(),
        ),
        at: tabs.findIndex((tab) => tab.ref === ref),
        gap: Number.isFinite(gap) ? gap : 0,
      };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (held?.pointer !== event.pointerId) return;
      // Let go where the page heard no release.
      if (event.buttons === 0) {
        end(event, true);
        return;
      }
      const moved = event.clientX - held.x;
      const own = held.boxes[held.at];
      const first = held.boxes[0];
      const last = held.boxes.at(-1);
      if (own === undefined || first === undefined || last === undefined) return;
      if (held.drag === undefined) {
        if (Math.abs(moved) < DRAG_FROM) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        dragged.current = true;
      }
      const dx = Math.min(last.right - own.right, Math.max(first.left - own.left, moved));
      // A tab it passes changes sides once the edge it leads with is past that tab's middle.
      const before = (box: DOMRect, i: number) =>
        i < held.at
          ? own.left + dx >= box.left + box.width / 2
          : own.right + dx > box.left + box.width / 2;
      held.drag = {
        ref: held.ref,
        from: held.at,
        to: held.boxes.filter((box, i) => i !== held.at && before(box, i)).length,
        dx,
        step: own.width + held.gap,
      };
      setDrag(held.drag);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      end(event, true);
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => {
      end(event, false);
    },
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => {
      end(event, true);
    },
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      // A key's click (detail 0) is never a drag's.
      if (!dragged.current || event.detail === 0) return;
      dragged.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  });
  /** Where a tab stands while one is dragged: the dragged one under the pointer, the others aside. */
  const styleOf = (index: number): CSSProperties | undefined => {
    if (drag === undefined) return undefined;
    const { from, to, dx, step } = drag;
    const by =
      index === from
        ? dx
        : from < to && index > from && index <= to
          ? -step
          : to < from && index >= to && index < from
            ? step
            : 0;
    return by === 0 ? undefined : { translate: `${String(by)}px 0` };
  };
  return { drag, handlers, styleOf };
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
  const { drag, handlers, styleOf } = useTabDrag(strip, state.tabs, moves.move);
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
    // The command key, Shift and an arrow move the tab a place along the row.
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step !== 0 && event.shiftKey && commandHeld(event)) {
      event.preventDefault();
      const place = at + step;
      if (place < 0 || place >= state.tabs.length) return;
      moveWith(
        strip.current,
        () => {
          moves.move(tab.ref, place);
        },
        "x",
      );
      focusTab(tab.ref);
      return;
    }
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
      data-moving={drag === undefined ? undefined : ""}
      onKeyDown={(event) => {
        backOnEscape(event, host, shownItem);
      }}
    >
      {state.tabs.map((tab, index) => (
        <Tab
          key={`${tab.kind}:${tab.ref}`}
          tab={tab}
          shown={tab.ref === state.shown}
          read={tab.ref === state.shown ? shownItem : undefined}
          pulse={tab.ref === state.shown ? host.pulse : 0}
          host={host}
          onKeyDown={onKeyDown}
          dragged={drag?.ref === tab.ref}
          style={styleOf(index)}
          {...handlers(tab.ref)}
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
  dragged,
  ...drag
}: {
  readonly tab: PanelTab;
  readonly shown: boolean;
  /** The shown tab's thing as its body read it. */
  readonly read: Item | undefined;
  readonly pulse: number;
  readonly host: ReturnType<typeof usePanelHost>;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>, tab: PanelTab, close: () => void) => void;
  readonly dragged: boolean;
} & ReturnType<ReturnType<typeof useTabDrag>["handlers"]> & {
    readonly style: CSSProperties | undefined;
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
    const inside = here || active === null || active === document.body || inPanel(active);
    moves.close(tab.ref);
    if (!inside) return;
    // Back to the tab it was opened from. Else, standing in the main view's place, the panel keeps
    // the focus while a tab is left, and gives the main view back with the last.
    const opened = openerOf(host.state, tab) !== undefined;
    if (!opened && host.mode === "cover" && host.state.tabs.length > 1) host.enter();
    else host.back({ tab, item });
  };
  return (
    <div
      ref={box}
      className={styles.tab}
      data-tab={tab.ref}
      data-key={tab.ref}
      data-shown={shown || undefined}
      data-dragged={dragged || undefined}
      data-part="panel-tab"
      {...drag}
      {...menu.rowProps}
      onPointerDown={(event) => {
        menu.rowProps.onPointerDown(event);
        drag.onPointerDown(event);
      }}
      onKeyDown={(event) => {
        menu.rowProps.onKeyDown(event);
        if (!event.defaultPrevented) {
          onKeyDown(event, tab, () => {
            close(true);
          });
        }
      }}
      onMouseDown={(event) => {
        menu.rowProps.onMouseDown(event);
        // The middle button's press starts no scrolling of its own (Windows' autoscroll), which
        // would take its click.
        if (event.button === 1) event.preventDefault();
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
