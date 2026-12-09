// The start of the top bar: the side menu's button, and in the app's window, which has no browser
// buttons, Back and Forward through the page's history, where a window over the view closes on
// Back. In a browser tab the browser's own buttons and keys do that. Where there is nowhere to go a
// button stays in its place, dimmed.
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

const styles = classes(css, ["start", "startButton"]);

const HIDDEN = "sidebar.hidden";

/** Whether the side menu is hidden on a wide window, and what hides or shows it. */
export function useSideMenuHidden(): readonly [boolean, Dispatch<SetStateAction<boolean>>] {
  const [hidden, setHidden] = useState(() => browserKept.read(HIDDEN) === "true");
  useEffect(() => {
    browserKept.keep(HIDDEN, hidden ? "true" : undefined);
  }, [hidden]);
  return [hidden, setHidden] as const;
}

const WIDE = "(min-width: 1024px)";

/** Whether the menu is a drawer: the window is narrower than the side menu's layout. */
export const menuIsDrawer = () => !window.matchMedia(WIDE).matches;

const subscribeWidth = (onChange: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
};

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
function useKeyed(): (id: ActionId, tip: string) => { tip: string; aria: string | undefined } {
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
  const t = useT();
  const expanded = useSyncExternalStore(subscribeWidth, menuIsDrawer) ? drawer : !menuHidden;
  const keyed = useKeyed();
  const side = keyed("side-menu", t("nav.sideMenu"));
  return (
    <div className={styles.start}>
      <Button
        className={styles.startButton}
        data-part="side-menu"
        aria-label={t("nav.sideMenu")}
        aria-expanded={expanded}
        aria-keyshortcuts={side.aria}
        data-tip={side.tip}
        onPress={onSideMenu}
      >
        <SideMenuIcon />
      </Button>
      {desktop === undefined ? null : <HistoryButtons />}
    </div>
  );
}

function HistoryButtons() {
  const t = useT();
  const keyed = useKeyed();
  const back = useSyncExternalStore(subscribeHistory, canGoBack);
  const forward = useSyncExternalStore(subscribeHistory, canGoForward);
  const backKeys = keyed("back", t("nav.back"));
  const forwardKeys = keyed("forward", t("nav.forward"));
  return (
    <>
      <Button
        className={styles.startButton}
        data-part="back"
        data-history=""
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
        data-history=""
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
    </>
  );
}
