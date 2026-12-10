// A space the person just closed, and the one press that opens it again: Open folder on its
// folder, whatever folder it is in. Closed in place, a toast says it; closed from its own tab, the
// tab carries it to where it lands (`/`), which says it the same way: a toast in the space it lands
// on, or a line with the button where the person chooses one, the welcome included.
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "react-aria-components";
import type { ClosedSpace, MadeSpace } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { tabKept } from "../kept.ts";
import { LANDING } from "@ttasks/client/today";
import { classes } from "./css.ts";
import { useFailure } from "./failure.ts";
import { useToast } from "./frame.ts";
import { openedFor } from "./opened.ts";
import { useMachineApi } from "./session.tsx";
import setup from "./Setup.module.css";
import css from "./WayOut.module.css";

const styles = classes(css, ["error", "way"]);
const buttons = classes(setup, ["primary", "secondary"]);

const KEY = "closed";

/** The tab goes to `/` having closed its own space. */
export const keepClosed = (closed: ClosedSpace): void => {
  tabKept.keep(KEY, JSON.stringify(closed));
};

/** The space this tab closed on its way here, if any. */
export function closedNow(): ClosedSpace | undefined {
  const value = tabKept.json(KEY) as Partial<Record<keyof ClosedSpace, unknown>> | undefined;
  const { id, name, folder, notRemembered } = value ?? {};
  return typeof id === "string" && typeof name === "string" && typeof folder === "string"
    ? { id, name, folder, ...(typeof notRemembered === "string" ? { notRemembered } : {}) }
    : undefined;
}

/** "Closed Garden.", and when machine.toml could not record it, what the command line says. */
export const closedLine = (said: string, closed: ClosedSpace): string =>
  closed.notRemembered === undefined ? said : `${said} ${closed.notRemembered}`;

/** It has been said where the tab landed. */
const forgetClosed = (): void => {
  tabKept.keep(KEY, undefined);
};

/** Opens a closed space again, and goes to it, or does `opened` in its place. */
function useOpenAgain(
  opened?: (made: MadeSpace) => void,
): (closed: ClosedSpace) => Promise<MadeSpace> {
  const api = useMachineApi();
  const navigate = useNavigate();
  const say = useToast();
  return useCallback(
    async (closed) => {
      const made = await api.openSpace(closed.folder);
      if (made.notRemembered !== undefined) say(made.notRemembered);
      if (opened !== undefined) opened(made);
      else {
        openedFor(made.id, made.copy);
        void navigate({ to: "/s/$space/$view", params: { space: made.id, view: LANDING } });
      }
      return made;
    },
    [api, navigate, opened, say],
  );
}

/**
 * The toast that says a space was closed, with Open again. `stay`: the tab stays where it is when
 * it opens, and `opened` runs instead.
 */
export function useSayClosed(): (closed: ClosedSpace, stay?: () => void) => void {
  const t = useT();
  const say = useToast();
  const api = useMachineApi();
  const failure = useFailure();
  const openAgain = useOpenAgain();
  return useCallback(
    (closed, stay) => {
      const failed = (error: unknown) => {
        const said = failure(error, t("space.openAgainFailed"));
        if (said !== undefined) say(said);
      };
      say(
        closedLine(t("space.closed", { name: closed.name }), closed),
        {
          label: { id: "space.openAgain" },
          run: () => {
            if (stay === undefined) openAgain(closed).catch(failed);
            else {
              api.openSpace(closed.folder).then((made) => {
                if (made.notRemembered !== undefined) say(made.notRemembered);
                stay();
              }, failed);
            }
          },
        },
        { plain: true },
      );
    },
    [api, failure, openAgain, say, t],
  );
}

/** In a space's tab: the space the tab closed on its way here, said once. */
export function ClosedArrival() {
  const sayClosed = useSayClosed();
  // Read once, as the tab arrives: a space this tab closes later is carried away, not said here.
  const [arrived] = useState(closedNow);
  const said = useRef(false);
  useEffect(() => {
    if (arrived === undefined || said.current) return;
    said.current = true;
    forgetClosed();
    sayClosed(arrived);
  }, [arrived, sayClosed]);
  return null;
}

/** Where the person chooses a space: the space the tab closed on its way here, and Open again. */
export function ClosedNote({
  closed,
  className,
}: {
  readonly closed: ClosedSpace;
  readonly className: string;
}) {
  const t = useT();
  return (
    <div className={className} data-part="closed-space" role="status">
      <p dir="auto">{closedLine(t("space.closed", { name: closed.name }), closed)}</p>
      <OpenAgain closed={closed} />
    </div>
  );
}

/** Open again, and why it did not work. Shown, the closed space has been said. */
export function OpenAgain({
  closed,
  primary = false,
  onOpened,
}: {
  readonly closed: ClosedSpace;
  /** The button is the way on where it stands. */
  readonly primary?: boolean;
  /** Where the space opened goes, in place of its landing view. */
  readonly onOpened?: (made: MadeSpace) => void;
}) {
  const t = useT();
  const failure = useFailure();
  const openAgain = useOpenAgain(onOpened);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | undefined>();
  // Said here: a reload of this page does not say it again.
  useEffect(forgetClosed, []);
  return (
    <div className={styles.way}>
      <Button
        className={primary ? buttons.primary : buttons.secondary}
        isDisabled={working}
        onPress={() => {
          setWorking(true);
          setError(undefined);
          openAgain(closed).catch((failed: unknown) => {
            setWorking(false);
            setError(failure(failed, t("space.openAgainFailed")));
          });
        }}
      >
        {t("space.openAgain")}
      </Button>
      {error === undefined ? null : (
        <p className={styles.error} role="alert" dir="auto">
          {error}
        </p>
      )}
    </div>
  );
}
