// Why this tab opened instead of TTasks's window (`ttasks open` put `w=` in the sign-in fragment):
// once per reason, until the person dismisses it. On a computer that refuses the window's sandbox,
// it names both ways out: the AppArmor profile an administrator installs once, and the person's own
// choice to run the window without the sandbox, with what that costs.
import { useState } from "react";
import { PRODUCT_ID } from "@ttasks/brand";
import { useT } from "../i18n/intl.tsx";
import { APPARMOR_COMMANDS } from "../apparmor.ts";
import type { Fragment } from "../route.ts";
import css from "./WindowNotice.module.css";
import { classes } from "./css.ts";

const styles = classes(css, ["notice", "commands"]);

type Reason = NonNullable<Fragment["window"]>;

const SEEN = `${PRODUCT_ID}.windowNotice`;

let arrived: Reason | undefined;

/** The reason the sign-in fragment carried, read once by the page's entry. */
export function setWindowNotice(reason: Reason | undefined): void {
  arrived = reason;
}

function seen(reason: Reason): boolean {
  try {
    return globalThis.localStorage.getItem(SEEN) === reason;
  } catch {
    return false;
  }
}

export function WindowNotice() {
  const t = useT();
  const [reason, setReason] = useState(() =>
    arrived !== undefined && !seen(arrived) ? arrived : undefined,
  );
  if (reason === undefined) return null;
  return (
    <div className={styles.notice} role="status" data-part="window-notice">
      <p>{reason === "apparmor" ? t("app.window.apparmor") : t("app.window.failed")}</p>
      {reason === "apparmor" ? (
        <>
          <pre className={styles.commands}>{APPARMOR_COMMANDS}</pre>
          <p>{t("app.window.scope")}</p>
        </>
      ) : null}
      <button
        type="button"
        onClick={() => {
          try {
            globalThis.localStorage.setItem(SEEN, reason);
          } catch {
            // Storage is blocked: the notice comes back with the next such tab.
          }
          setReason(undefined);
        }}
      >
        {t("app.window.dismiss")}
      </button>
    </div>
  );
}
