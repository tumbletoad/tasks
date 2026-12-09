// A window over the page: one at a time, centered over the view, which stays mounted and dimmed
// behind it, so its scroll, its rows and its focus are where they were when the window closes.
// Below 720 px the window is the whole screen.
//
// `WindowOverlay` is the overlay; `WindowFrame` the layout inside it: a header with the path, the
// window's tools and Close, a heading under it, the main column, and the properties in one narrow
// column beside it (behind Details on a phone), with a foot fixed under the main column. A task's
// window has no properties column: its facts stand with its heading, and its text takes the width. A window with parts of its own (Settings) has a navigation
// column on the left instead of the properties; on a phone it shows either that column or the main
// one. The frame does not know it sits in an overlay.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { classes } from "../app/css.ts";
import { CrossIcon, ChevronIcon } from "../app/Icons.tsx";
import { useT } from "../i18n/intl.tsx";
import { useFocusReturn } from "../library/parts.tsx";
import css from "./Window.module.css";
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
  "details",
  "main",
  "nav",
  "side",
  "foot",
]);

/** The fields words are typed in: a chosen radio, switch or check box is not one. */
const TEXT_FIELDS =
  "textarea, input:not([type]), input:is([type='text'], [type='search'], [type='email'], " +
  "[type='url'], [type='tel'], [type='password'], [type='number'])";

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
  oneColumn = false,
  children,
}: {
  readonly label: string;
  /** What the window shows: its ID and its reference, as the list's rows name it, for a task. */
  readonly id?: string;
  readonly name?: string;
  readonly onClose: () => void;
  /** As tall as what it holds, up to a task window's height: a thing still being written. */
  readonly fit?: boolean;
  /** No properties beside the text: the main column takes the window's whole width (a task's). */
  readonly oneColumn?: boolean;
  readonly children: ReactNode;
}) {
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
  const close = useRef(onClose);
  close.current = onClose;
  // On the window and after the page's own handlers: a key a field or a menu took is theirs.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
    };
  }, []);
  return (
    <ModalOverlay
      ref={dimMotion}
      className={styles.overlay}
      isOpen
      isDismissable
      isKeyboardDismissDisabled
      shouldCloseOnInteractOutside={(element) =>
        element.classList.contains(styles.overlay) && !typedAtPress.current
      }
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal className={fit ? `${styles.modal} ${styles.fit}` : styles.modal}>
        <Dialog
          className={styles.dialog}
          aria-label={label}
          data-part="window-dialog"
          data-window=""
          data-key={id}
          data-ref={name}
        >
          <div className={styles.frame} data-columns={oneColumn ? "one" : undefined}>
            {children}
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

export interface WindowFrameProps {
  /** Where the thing is, each part a link. */
  readonly path: ReactNode;
  /** The way back to what the window showed before it, when it followed a link. */
  readonly back?: { readonly label: string; readonly go: () => void } | undefined;
  /** The window's own actions before Close: its tools, then a menu of the rare ones. */
  readonly menu?: ReactNode;
  readonly onClose: () => void;
  /** Before the heading, such as a check box. */
  readonly lead?: ReactNode;
  /** The heading: focus starts on it, and again when `id` changes. */
  readonly heading: ReactNode;
  /** What stands with the heading: a check box, a brief. */
  readonly title: ReactNode;
  /** Key of what the window shows: focus goes to the heading when it changes. */
  readonly id: string;
  readonly main: ReactNode;
  /** The properties, one under the other. */
  readonly side?: ReactNode;
  /** The window's parts, one column on the left; one shows in the main column. */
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

export function WindowFrame({
  path,
  back,
  menu,
  onClose,
  lead,
  heading,
  title,
  id,
  main,
  side,
  nav,
  listing = false,
  foot,
  start,
  headingLabel,
}: WindowFrameProps) {
  const t = useT();
  const head = useRef<HTMLHeadingElement>(null);
  // Back from a window its path opened (a project's): focus goes to the link followed, after the
  // heading took it as the window came.
  const pathOf = useRef<HTMLElement>(null);
  useFocusReturn(pathOf);
  const sideId = useId();
  const [details, setDetails] = useState(false);
  const footing = useFootRoom();
  // Focus starts on the heading, before the dialog would take it for itself, without a scroll. Its
  // ring shows only for the keyboard: a window opened by a click or a link looks at rest.
  useLayoutEffect(() => {
    const field = start?.current;
    if (field !== null && field !== undefined) {
      field.focus({ preventScroll: true });
      return;
    }
    const heading = head.current;
    if (heading === null) return;
    heading.toggleAttribute("data-focus-ring", input === "key");
    heading.focus({ preventScroll: true });
  }, [id, start]);
  return (
    <>
      {nav === undefined ? null : (
        <div className={styles.nav} data-listing={listing || undefined}>
          {nav}
        </div>
      )}
      <header className={styles.head}>
        {back === undefined ? null : (
          <button type="button" className={styles.back} data-part="window-back" onClick={back.go}>
            <ChevronIcon />
            <span dir="auto">{back.label}</span>
          </button>
        )}
        <nav
          ref={pathOf}
          className={styles.path}
          aria-label={t("window.path")}
          data-part="window-path"
        >
          {path}
        </nav>
        <div className={styles.tools} data-part="window-tools">
          {menu === undefined ? null : <span className={styles.menu}>{menu}</span>}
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
        </div>
      </header>
      <div className={styles.title}>
        {lead === undefined ? null : <span data-lead="">{lead}</span>}
        <h2 ref={head} tabIndex={-1} data-part="window-heading" aria-label={headingLabel}>
          {heading}
        </h2>
        {title}
        {side === undefined ? null : (
          <button
            type="button"
            className={styles.details}
            data-part="window-details"
            aria-expanded={details}
            aria-controls={sideId}
            onClick={() => {
              setDetails(!details);
            }}
          >
            {t(details ? "window.hideDetails" : "window.details")}
          </button>
        )}
      </div>
      <div className={styles.main} data-part="window-main">
        {main}
      </div>
      {side === undefined ? null : (
        <aside
          id={sideId}
          className={styles.side}
          data-open={details || undefined}
          aria-label={t("window.properties")}
        >
          {side}
        </aside>
      )}
      {foot === undefined ? null : (
        <div ref={footing} className={styles.foot}>
          {foot}
        </div>
      )}
    </>
  );
}

/** A tool button for the header, such as the menu's. */
export const toolClass = styles.tool;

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

/**
 * Keeps `--k-foot` at the room the foot takes from the bottom of the screen, so a toast stands
 * above the composer and its actions instead of over them.
 */
function useFootRoom(): (element: HTMLDivElement | null) => () => void {
  return useCallback((element: HTMLDivElement | null) => {
    const root = document.documentElement;
    if (element === null) return () => undefined;
    const measure = () => {
      const room = Math.max(0, window.innerHeight - element.getBoundingClientRect().top);
      root.style.setProperty("--k-foot", `${String(Math.round(room))}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      root.style.removeProperty("--k-foot");
    };
  }, []);
}
