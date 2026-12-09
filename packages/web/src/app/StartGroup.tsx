// The start of the top bar: the side menu's button, and in the app's window, which has no browser
// buttons, Back and Forward through the page's history, where a window over the view closes on
// Back. In a browser tab the browser's own buttons and keys do that. Where there is nowhere to go a
// button stays in its place, dimmed. Back and Forward stand over a window and its dim, where a
// person can reach them as they reach the keys; the side menu's button stays under.
//
// On a wide window the button hides and shows the side menu, which stays hidden for this browser
// like its width (SidebarEdge.tsx); below 1,024 px it opens the menu as a drawer.
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Button } from "react-aria-components";
import { desktop } from "../desktop.ts";
import { useT } from "../i18n/intl.tsx";
import { browserKept } from "../kept.ts";
import { ariaKeys, isMac, keysOf, type ActionId } from "../keys/keymap.ts";
import { useKeyLabel } from "../keys/labels.ts";
import { classes } from "./css.ts";
import { NextIcon, PreviousIcon, SideMenuIcon } from "./Icons.tsx";
import css from "./Shell.module.css";
import { useViewportWidth } from "./viewport.ts";

const styles = classes(css, ["start", "history", "startButton"]);

const HIDDEN = "sidebar.hidden";

/** Whether the side menu is hidden on a wide window, and what hides or shows it. */
export function useSideMenuHidden(): readonly [boolean, Dispatch<SetStateAction<boolean>>] {
  const [hidden, setHidden] = useState(() => browserKept.read(HIDDEN) === "true");
  useEffect(() => {
    browserKept.keep(HIDDEN, hidden ? "true" : undefined);
  }, [hidden]);
  return [hidden, setHidden] as const;
}

/** The narrowest window that docks the side menu (Shell.module.css). */
const DOCKS = 1024;

/** Whether the menu is a drawer: the window is narrower than the side menu's layout. */
export const menuIsDrawer = () => window.innerWidth < DOCKS;

// The window's own history: the Navigation API, which the window's engine has.
const subscribeHistory = (onChange: () => void) => {
  navigation.addEventListener("currententrychange", onChange);
  return () => {
    navigation.removeEventListener("currententrychange", onChange);
  };
};
const canGoBack = () => navigation.canGoBack;
const canGoForward = () => navigation.canGoForward;

/** The press that `id` is, for a tip and for `aria-keyshortcuts`. */
export function useKeyed(): (
  id: ActionId,
  tip: string,
) => { tip: string; aria: string | undefined } {
  const t = useT();
  const keyLabel = useKeyLabel();
  return (id, tip) => {
    const keys = keysOf(id, true);
    const first = keys[0];
    return {
      tip: first === undefined ? tip : t("keys.tip", { tip, key: keyLabel(first) }),
      aria: ariaKeys(keys, isMac()),
    };
  };
}

export function StartGroup({
  menuHidden,
  drawer,
  onSideMenu,
}: {
  /** Whether the side menu is hidden on a wide window. */
  readonly menuHidden: boolean;
  /** Whether the drawer is open on a narrow one. */
  readonly drawer: boolean;
  readonly onSideMenu: () => void;
}) {
  const expanded = useViewportWidth() < DOCKS ? drawer : !menuHidden;
  return (
    <>
      <div className={styles.start}>
        <SideMenuButton expanded={expanded} onPress={onSideMenu} />
      </div>
      {desktop === undefined ? null : <HistoryButtons />}
    </>
  );
}

/** The side menu's button; the open drawer has its own at the same place, which closes it. */
export function SideMenuButton({
  expanded,
  onPress,
}: {
  readonly expanded: boolean;
  readonly onPress: () => void;
}) {
  const t = useT();
  const side = useKeyed()("side-menu", t("nav.sideMenu"));
  return (
    <Button
      className={styles.startButton}
      data-part="side-menu"
      aria-label={t("nav.sideMenu")}
      aria-expanded={expanded}
      aria-keyshortcuts={side.aria}
      data-tip={side.tip}
      onPress={onPress}
    >
      <SideMenuIcon />
    </Button>
  );
}

function HistoryButtons() {
  const t = useT();
  const keyed = useKeyed();
  const back = useSyncExternalStore(subscribeHistory, canGoBack);
  const forward = useSyncExternalStore(subscribeHistory, canGoForward);
  const backKeys = keyed("back", t("nav.back"));
  const forwardKeys = keyed("forward", t("nav.forward"));
  // A top layer for React Aria: a window's modal leaves it reachable, and a press on it is not
  // outside the window, which would close it before Back does.
  return (
    <div className={styles.history} data-react-aria-top-layer="">
      <Button
        className={styles.startButton}
        data-part="back"
        aria-label={t("nav.back")}
        aria-keyshortcuts={backKeys.aria}
        data-tip={backKeys.tip}
        isDisabled={!back}
        onPress={() => {
          history.back();
        }}
      >
        <PreviousIcon />
      </Button>
      <Button
        className={styles.startButton}
        data-part="forward"
        aria-label={t("nav.forward")}
        aria-keyshortcuts={forwardKeys.aria}
        data-tip={forwardKeys.tip}
        isDisabled={!forward}
        onPress={() => {
          history.forward();
        }}
      >
        <NextIcon />
      </Button>
    </div>
  );
}
