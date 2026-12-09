// The side panel: tasks a person keeps beside the list, each a tab, one shown. It stands below the
// top bar at the page's end, its width the person's (dragged at its divider), until the list would
// have less than its own room: then it takes the main view's place, as it does when maximised.
// Only the shown tab's task is drawn: what is typed in it is kept for the task (unsent.ts), so a
// tab that goes and comes back finds it. It never animates its width; what it shows fades in.
//
// The tabs are text, the shown one in ink over the accent's line. Arrows move between them, Enter
// shows one, Delete closes it, and its menu (a right click, Shift+F10) offers Open as a window,
// Close and Close the others. A middle click closes. Escape in the panel, with nothing of its own
// to close, gives the focus back to the list.
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { classes } from "../app/css.ts";
import { ContextMenu, useRowMenu } from "../app/ContextMenu.tsx";
import { Separator, useEdgeDrag } from "../app/Edge.tsx";
import { CrossIcon, NarrowIcon, PanelIcon, WideIcon } from "../app/Icons.tsx";
import shellCss from "../app/Shell.module.css";
import { useKeyed } from "../app/StartGroup.tsx";
import { Button } from "react-aria-components";
import { SIDEBAR_LEAST } from "../app/SidebarEdge.tsx";
import { useViewportWidth } from "../app/viewport.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { isMac } from "../keys/keymap.ts";
import { reachList } from "../list/reach.ts";
import { priorityOf } from "../row/model.ts";
import priorityCss from "../row/priority.module.css";
import { useLive } from "../store/hooks.ts";
import type { TaskRow } from "@ttasks/client/store";
import { focusRowOf } from "../task/Tasks.tsx";
import { useTaskRow } from "../task/useTaskRow.ts";
import type { Panel, PanelMode } from "./context.ts";
import css from "./Panel.module.css";
import { PanelTask, useUndock } from "./PanelTask.tsx";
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
  "strip",
  "tab",
  "mark",
  "name",
  "close",
  "line",
  "body",
  "empty",
]);
const { cue } = classes(priorityCss, ["cue"]);
const shell = classes(shellCss, ["startButton"]);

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
  const [listAsked, setListAsked] = useState(0);
  const toList = useCallback(() => {
    setListAsked((n) => n + 1);
  }, []);
  const open = useCallback(
    (task: { readonly ref: string; readonly title?: string }, focus: boolean) => {
      const row = [...live.getState().tasks.values()].find((r) => r.ref === task.ref);
      moves.add({ kind: "task", ref: task.ref, title: task.title ?? row?.title ?? task.ref });
      // A panel in the main view's place hides the list: the person goes in with the task.
      if (focus || covers) setFocusAsked((n) => n + 1);
    },
    [live, moves, covers],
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
      toList,
      pulse,
      focusAsked,
      listAsked,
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
      toList,
      pulse,
      focusAsked,
      listAsked,
      fits,
      resize,
    ],
  );
}

/** The panel as the shell lays it out: nothing while it is hidden. */
export function SidePanel({ host }: { readonly host: ReturnType<typeof usePanelHost> }) {
  const t = useT();
  const { state, mode } = host;
  const body = useRef<HTMLDivElement>(null);
  // Asked for the focus: the shown tab's heading takes it once its task is drawn; an empty panel,
  // or a task not drawn within a second, takes it itself.
  useEffect(() => {
    if (host.focusAsked === 0) return;
    let frames = 0;
    let frame = requestAnimationFrame(function find() {
      const within = body.current;
      const heading = within?.querySelector<HTMLElement>('[data-part="window-heading"]');
      if (heading !== null && heading !== undefined) {
        heading.focus({ preventScroll: true });
        return;
      }
      frames += 1;
      const empty = within?.querySelector('[data-part="panel-empty"]') !== null;
      if (frames < 60 && !empty) frame = requestAnimationFrame(find);
      else within?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [host.focusAsked]);
  // Asked for the list: after the render that lets the main view take the focus again.
  useEffect(() => {
    if (host.listAsked === 0) return;
    if (!reachList()) document.getElementById("main")?.focus();
  }, [host.listAsked]);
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
  // The shown tab's task, read as the window reads its own. One that became a routine leaves.
  const read = useTaskRow(mode === "hidden" ? undefined : shown?.ref, (why) => {
    if (why === "routine" && shown !== undefined) host.moves.close(shown.ref);
  });
  if (mode === "hidden") return null;
  return (
    <aside
      className={styles.panel}
      data-panel={mode}
      aria-label={t("panel.label")}
      onKeyDown={(event) => {
        // Escape with nothing of the panel's own to close: back to the list, which the panel gives
        // back first when it stands in its place.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (mode === "cover") {
          event.preventDefault();
          host.leave();
          host.toList();
        } else if (reachList()) event.preventDefault();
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
      <Tabs host={host} shownRow={read.row} />
      <div
        ref={body}
        className={styles.body}
        role="tabpanel"
        tabIndex={-1}
        aria-label={shown?.title ?? t("panel.label")}
        data-part="panel-body"
      >
        {shown === undefined ? (
          <p className={styles.empty} data-part="panel-empty">
            {t("panel.empty", { mod: isMac() ? "⌘" : "Ctrl" })}
          </p>
        ) : (
          <PanelTask key={shown.ref} tab={shown} read={read} />
        )}
      </div>
    </aside>
  );
}

/** The strip of tabs: one line, scrolled sideways when they do not fit. */
function Tabs({
  host,
  shownRow,
}: {
  readonly host: ReturnType<typeof usePanelHost>;
  readonly shownRow: TaskRow | undefined;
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
          key={tab.ref}
          tab={tab}
          shown={tab.ref === state.shown}
          read={tab.ref === state.shown ? shownRow : undefined}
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
  /** The shown tab's task as the panel read it. */
  readonly read: TaskRow | undefined;
  readonly pulse: number;
  readonly host: ReturnType<typeof usePanelHost>;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>, tab: PanelTab, close: () => void) => void;
}) {
  const t = useT();
  const { tasks } = useLive();
  const { moves } = host;
  const inLive = useMemo(
    () => [...tasks.values()].find((r) => r.ref === tab.ref),
    [tasks, tab.ref],
  );
  const row = read ?? inLive;
  const title = row?.title ?? tab.title;
  // A title changed since the tab was made is the tab's from now on.
  useEffect(() => {
    if (row !== undefined) moves.rename(tab.ref, row.title);
  }, [row, moves, tab.ref]);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRowMenu(button);
  // The shown tab, and each answer to a row's click, in sight in the strip.
  useEffect(() => {
    if (shown) button.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [shown, pulse]);
  const undock = useUndock();
  // As a window's Close: the focus goes back to the task's row, else to the list. A middle click
  // takes it there only from the panel, or from nowhere.
  const close = (here: boolean) => {
    const active = document.activeElement;
    const inside =
      here ||
      active === null ||
      active === document.body ||
      button.current?.closest("aside")?.contains(active) === true;
    moves.close(tab.ref);
    if (inside) {
      requestAnimationFrame(() => {
        focusRowOf(row?.id);
      });
    }
  };
  return (
    <div
      className={styles.tab}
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
        <span
          className={`${styles.mark} ${cue}`}
          data-priority={row === undefined ? undefined : priorityOf(row.priority)}
          data-done={(row !== undefined && row.lifecycle !== "active") || undefined}
          aria-hidden="true"
        />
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
            {
              kind: "action",
              id: "window",
              text: t("panel.undock"),
              part: "menu-window",
              run: () => {
                undock(row ?? tab);
              },
            },
            { kind: "line" },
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
