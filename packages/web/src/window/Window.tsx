// A window over the page: one at a time, centered over the view, which stays mounted and dimmed
// behind it, so its scroll, its rows and its focus are where they were when the window closes.
// Its width is the person's (WindowEdges.tsx), but for Settings. Below 720 px of room the window
// takes all of it.
//
// `WindowOverlay` is the overlay; `WindowFrame` the layout inside it, one column: a header with the
// path, the window's tools and Close, a heading with what stands with it (a brief, the facts as
// chips), the main column over the window's width, and a foot fixed under it. A window with parts
// of its own (Settings) has a navigation column on the left, and its heading, the part shown, is
// the path's end; on a phone it shows either that column or the main one. The frame does not know
// it sits in an overlay, but that it takes the focus.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { classes } from "../app/css.ts";
import { CrossIcon, ChevronIcon, PanelIcon, WindowIcon } from "../app/Icons.tsx";
import { useT } from "../i18n/intl.tsx";
import { actionOf, windowOver } from "../keys/keymap.ts";
import { useMachine } from "../app/machine.ts";
import { useFocusReturn } from "../library/parts.tsx";
import { PanelFocus } from "../panel/context.ts";
import css from "./Window.module.css";
import { WIDTH_PROPERTY, WINDOW_USUAL, WindowEdges, useWindowWidth } from "./WindowEdges.tsx";
import { dimMotion } from "../theme/motion.ts";

const styles = classes(css, [
  "overlay",
  "modal",
  "dialog",
  "fit",
  "frame",
  "form",
  "head",
  "path",
  "tools",
  "menu",
  "tool",
  "back",
  "title",
  "main",
  "nav",
  "foot",
]);

/** A frame takes the focus as it comes, and when what it shows changes: true in a window. */
const TakesFocus = createContext(false);

/** The fields words are typed in: a chosen radio, switch or check box is not one. */
const TEXT_FIELDS =
  "textarea, input:not([type]), input:is([type='text'], [type='search'], [type='email'], " +
  "[type='url'], [type='tel'], [type='password'], [type='number'])";

/**
 * What had the focus outside every window when one opened. A window that follows another (an add
 * that opens what it made) opens with the focus nowhere, and gives it back here as it closes.
 */
let openedFrom: HTMLElement | undefined;

/** The focus in a field the person writes in, after what it holds, as clicking below its text puts it. */
function toEnd(field: HTMLElement): void {
  field.focus();
  const end = document.createRange();
  end.selectNodeContents(field);
  end.collapse(false);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(end);
}

/** Focus is in a field where words are being typed. */
function typing(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLElement && (active.isContentEditable || active.matches(TEXT_FIELDS));
}

/**
 * The overlay: Escape closes it wherever the focus is, unless something inside took the key first (a
 * picker, a menu, an editor), and a click on the dimmed view closes it unless words were being typed when it was pressed: by
 * the time the overlay asks, the press has already taken the focus from the field. A click on
 * another layer of the page (a toast and its Undo) is not a click on the view.
 */
export function WindowOverlay({
  label,
  id,
  name,
  onClose,
  fit = false,
  ownWidth = false,
  giveBack,
  children,
}: {
  readonly label: string;
  /** What the window shows: its ID and its reference, as the list's rows name it, for a task. */
  readonly id?: string;
  readonly name?: string;
  readonly onClose: () => void;
  /** As tall as what it holds, up to a task window's height: a thing still being written. */
  readonly fit?: boolean;
  /** Its own usual width, which the person does not drag: Settings. */
  readonly ownWidth?: boolean;
  /**
   * The page gives the focus back as the window closes: it is handed what had the focus outside
   * every window when the first one opened, and the window gives back nothing itself.
   */
  readonly giveBack?: (opener: HTMLElement | undefined) => void;
  readonly children: ReactNode;
}) {
  const width = useWindowWidth();
  const drawn = ownWidth ? WINDOW_USUAL : width.kept;
  const modal = useRef<HTMLDivElement>(null);
  // On the page's root: the toast stands beside the window, and reads its width there too. It
  // stays when the window goes: the window that follows may set its own first, and nothing reads
  // it while none is open.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty(WIDTH_PROPERTY, `${String(drawn)}px`);
  }, [drawn]);
  const typedAtPress = useRef(false);
  // On the window and in its capture phase, so it runs before the overlay's own listeners.
  useEffect(() => {
    const press = () => {
      typedAtPress.current = typing();
    };
    window.addEventListener("pointerdown", press, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
    };
  }, []);
  const handBack = useRef(giveBack);
  handBack.current = giveBack;
  // Read as the window first renders: a field in it that takes the focus does so before any effect.
  const [before] = useState(() => document.activeElement);
  useLayoutEffect(() => {
    if (
      before instanceof HTMLElement &&
      before !== document.body &&
      !before.closest("[data-window]")
    ) {
      openedFrom = before;
    }
    const from = openedFrom;
    return () => {
      handBack.current?.(from);
      requestAnimationFrame(() => {
        if (windowOver()) return;
        openedFrom = undefined;
        if (handBack.current !== undefined) return;
        // Only a focus that went nowhere: the overlay gives it back where it can.
        const now = document.activeElement;
        const lost = now === null || now === document.body;
        if (lost && from?.isConnected === true) from.focus();
      });
    };
  }, [before]);
  const close = useRef(onClose);
  close.current = onClose;
  const { singleKeys } = useMachine();
  // On the window and after the page's own handlers: a key a field or a menu took is theirs.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close.current();
      } else if (actionOf(event, "window", singleKeys) === "compose") {
        const field = modal.current?.querySelector<HTMLElement>('[data-part="composer"]');
        if (field == null) return;
        event.preventDefault();
        toEnd(field);
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
    };
  }, [singleKeys]);
  return (
    <ModalOverlay
      ref={dimMotion}
      className={styles.overlay}
      isOpen
      isDismissable
      isKeyboardDismissDisabled
      // A click on the dim, or beside it on the side panel: under the modal the panel is inert, so
      // the click lands on what holds it.
      shouldCloseOnInteractOutside={(element) =>
        (element.classList.contains(styles.overlay) ||
          element.contains(document.querySelector("aside[data-panel]"))) &&
        !typedAtPress.current
      }
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal ref={modal} className={fit ? `${styles.modal} ${styles.fit}` : styles.modal}>
        <Dialog
          className={styles.dialog}
          aria-label={label}
          data-part="window-dialog"
          data-window=""
          data-key={id}
          data-ref={name}
        >
          <div className={styles.frame}>
            <TakesFocus value>{children}</TakesFocus>
          </div>
          {ownWidth ? null : <WindowEdges width={width} modal={modal} />}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

/** The frame's way to the other place it can stand, beside its Close. */
export interface FrameMove {
  readonly to: "panel" | "window";
  readonly go: () => void;
}

export interface WindowFrameProps {
  /** Where the thing is, each part a link. */
  readonly path: ReactNode;
  /** The way back to what the window showed before it, when it followed a link. */
  readonly back?: { readonly label: string; readonly go: () => void } | undefined;
  /** The window's own actions before Close: its tools, then a menu of the rare ones. */
  readonly menu?: ReactNode;
  /** Where else the frame can stand: the side panel from a window, a window from the panel. */
  readonly move?: FrameMove | undefined;
  /** None in the panel, whose tabs close what they show. */
  readonly onClose?: (() => void) | undefined;
  /** Before the heading, such as a check box. */
  readonly lead?: ReactNode;
  /** The heading: in a window, focus starts on it, and again when `id` changes. */
  readonly heading: ReactNode;
  /** What stands with the heading: a brief, the facts. */
  readonly title?: ReactNode;
  /** Key of what the window shows: focus goes to the heading when it changes. */
  readonly id: string;
  readonly main: ReactNode;
  /** The window's parts, one column on the left; one shows in the main column, and the heading
   * names it at the path's end. */
  readonly nav?: ReactNode;
  /** On a phone, the navigation shows in place of the main column. */
  readonly listing?: boolean;
  /** Fixed under the main column: a composer. */
  readonly foot?: ReactNode;
  /** Where focus starts instead of the heading: the first field of a thing still being written. */
  readonly start?: RefObject<HTMLElement | null>;
  /** The heading's name, where its words are a field's. */
  readonly headingLabel?: string;
}

/**
 * A frame's header, the hairline under it: the way back when a link was followed, where the thing
 * is, then its tools, its other place and Close. A page in the side panel stands under it too.
 */
export function FrameHead({
  path,
  pathRef,
  back,
  menu,
  move,
  onClose,
}: Pick<WindowFrameProps, "path" | "back" | "menu" | "move" | "onClose"> & {
  readonly pathRef?: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  return (
    <header className={styles.head}>
      {back === undefined ? null : (
        <button type="button" className={styles.back} data-part="window-back" onClick={back.go}>
          <ChevronIcon />
          <span dir="auto">{back.label}</span>
        </button>
      )}
      <nav
        ref={pathRef}
        className={styles.path}
        aria-label={t("window.path")}
        data-part="window-path"
      >
        {path}
      </nav>
      <div className={styles.tools} data-part="window-tools">
        {menu === undefined ? null : <span className={styles.menu}>{menu}</span>}
        {move === undefined ? null : (
          <button
            type="button"
            className={styles.tool}
            data-part={move.to === "panel" ? "window-dock" : "window-undock"}
            aria-label={t(move.to === "panel" ? "panel.dock" : "panel.undock")}
            data-tip={t(move.to === "panel" ? "panel.dock" : "panel.undock")}
            onClick={move.go}
          >
            {move.to === "panel" ? <PanelIcon /> : <WindowIcon />}
          </button>
        )}
        {onClose === undefined ? null : (
          <button
            type="button"
            className={styles.tool}
            data-part="window-close"
            aria-label={t("window.close")}
            data-tip={t("window.closeTip")}
            onClick={onClose}
          >
            <CrossIcon />
          </button>
        )}
      </div>
    </header>
  );
}

export function WindowFrame({
  path,
  back,
  menu,
  move,
  onClose,
  lead,
  heading,
  title,
  id,
  main,
  nav,
  listing = false,
  foot,
  start,
  headingLabel,
}: WindowFrameProps) {
  const head = useRef<HTMLHeadingElement>(null);
  // Back from a window its path opened (a project's): focus goes to the link followed, after the
  // heading took it as the window came.
  const pathOf = useRef<HTMLElement>(null);
  useFocusReturn(pathOf);
  const footing = useFootRoom();
  const takesFocus = useContext(TakesFocus);
  const inPanel = useContext(PanelFocus);
  // Focus starts on the heading, before the dialog would take it for itself, without a scroll. Its
  // ring shows only for the keyboard: a window opened by a click or a link looks at rest. In the
  // side panel, the panel puts it there when asked.
  useLayoutEffect(() => {
    if (!takesFocus) {
      // Named while the frame is drawn, and no longer once it is gone.
      inPanel?.(start?.current ?? head.current);
      return () => {
        inPanel?.(null);
      };
    }
    const field = start?.current;
    if (field !== null && field !== undefined) {
      field.focus({ preventScroll: true });
      return undefined;
    }
    const heading = head.current;
    heading?.toggleAttribute("data-focus-ring", input === "key");
    heading?.focus({ preventScroll: true });
    return undefined;
  }, [id, start, takesFocus, inPanel]);
  const named = (
    <h2 ref={head} tabIndex={-1} data-part="window-heading" aria-label={headingLabel}>
      {heading}
    </h2>
  );
  return (
    <>
      {nav === undefined ? null : (
        <div className={styles.nav} data-listing={listing || undefined}>
          {nav}
        </div>
      )}
      <FrameHead
        path={
          nav === undefined ? (
            path
          ) : (
            <>
              {path}
              <span data-sep="" aria-hidden="true" />
              {named}
            </>
          )
        }
        pathRef={pathOf}
        back={back}
        menu={menu}
        move={move}
        onClose={onClose}
      />
      {nav === undefined ? (
        <div className={styles.title}>
          {lead === undefined || lead === null ? null : <span data-lead="">{lead}</span>}
          {named}
          {title}
        </div>
      ) : null}
      <div className={styles.main} data-part="window-main">
        {main}
      </div>
      {foot === undefined ? null : (
        <div ref={footing} className={styles.foot}>
          {foot}
        </div>
      )}
    </>
  );
}

/** The window that shows `key` (a task's ID), when it is open. */
export const windowShowing = (key: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-window][data-key="${CSS.escape(key)}"]`);

/** A tool button for the header, such as the menu's. */
export const toolClass = styles.tool;

/** What holds a frame outside a window: its grid. */
export const frameClass = styles.frame;

/** A form around a whole frame, its parts still the frame's own. */
export const formClass = styles.form;

/** What the person used last: the heading's ring shows only after a key. */
let input: "key" | "pointer" = "pointer";
if (typeof document !== "undefined") {
  document.addEventListener(
    "keydown",
    () => {
      input = "key";
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    () => {
      input = "pointer";
    },
    true,
  );
}

/** The room each shown frame's foot takes from the bottom of the screen. */
const feet = new Map<HTMLElement, number>();

/**
 * Keeps `--k-foot` at the room a foot takes from the bottom of the screen, so a toast stands above
 * the composer and its actions instead of over them: a window's foot, else the tallest shown.
 */
function showFoot(): void {
  let room: number | undefined;
  let inWindow = false;
  for (const [element, taken] of feet) {
    const windowed = element.closest("[data-window]") !== null;
    if (room === undefined || (windowed && !inWindow) || (windowed === inWindow && taken > room)) {
      room = taken;
      inWindow = windowed;
    }
  }
  const root = document.documentElement;
  if (room === undefined) root.style.removeProperty("--k-foot");
  else root.style.setProperty("--k-foot", `${String(Math.round(room))}px`);
}

function useFootRoom(): (element: HTMLDivElement | null) => () => void {
  return useCallback((element: HTMLDivElement | null) => {
    if (element === null) return () => undefined;
    const measure = () => {
      feet.set(element, Math.max(0, window.innerHeight - element.getBoundingClientRect().top));
      showFoot();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      feet.delete(element);
      showFoot();
    };
  }, []);
}
