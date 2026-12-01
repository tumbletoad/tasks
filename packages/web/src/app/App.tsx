// The signed-in page: the router inside the browser's sign-in and this machine's settings. When
// the service refuses the token, the page forgets it and shows the signed-out page.
import { RouterProvider } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { desktop } from "../desktop.ts";
import { Api } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { keepToken, type TokenStore } from "../stored.ts";
import css from "./App.module.css";
import { MachineContext, useMachineControl } from "./machine.ts";
import { router } from "./router.tsx";
import { WindowNotice } from "./WindowNotice.tsx";
import { AuthContext, type Auth } from "./session.tsx";
import { classes } from "./css.ts";

const styles = classes(css, ["out"]);

export function App({
  token,
  build,
  store,
}: {
  readonly token: string | null;
  readonly build: string;
  readonly store: TokenStore | undefined;
}) {
  const [out, setOut] = useState(token === null);
  const api = useMemo(
    () => (token === null ? undefined : new Api(token, build, () => undefined)),
    [token, build],
  );
  const machine = useMachineControl(out ? undefined : api);
  const signedOut = useCallback(() => {
    keepToken(store, null);
    setOut(true);
  }, [store]);
  const auth = useMemo<Auth | undefined>(
    () => (token === null ? undefined : { token, build, signedOut }),
    [token, build, signedOut],
  );
  // Why a tab opened instead of the window shows above every screen: First Start and the space
  // chooser too, which a person on a computer that refuses the window's sandbox meets first.
  if (out || auth === undefined) {
    return (
      <>
        <WindowNotice />
        <SignedOutPage />
      </>
    );
  }
  return (
    <MachineContext.Provider value={machine}>
      <AuthContext.Provider value={auth}>
        <WindowNotice />
        <RouterProvider router={router} />
      </AuthContext.Provider>
    </MachineContext.Provider>
  );
}

/** The page a browser without a token sees. The desktop window signs in again by itself. */
export function SignedOutPage() {
  const t = useT();
  useEffect(() => {
    desktop?.signIn();
  }, []);
  return (
    <main className={styles.out} data-phase="signed_out">
      <p>{desktop === undefined ? t("app.signedOut") : t("app.signingIn")}</p>
    </main>
  );
}
