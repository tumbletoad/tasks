// The one button that gets a space out of a state that is not open, where one press does: Try
// again, Try the upgrade again, Recover, or Restore, which asks first (Restore.tsx), bound to the
// space's ID and its folder as the list shows it. While it works it says so; a refusal says why in
// the service's words. And the service's words with the folders in them marked, wherever the page
// shows them.
import { useState, type ReactNode } from "react";
import { Button } from "react-aria-components";
import type { RestoreOffer, WayOutAnswer } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { classes } from "./css.ts";
import { useFailure } from "./failure.ts";
import { RestoreDialog } from "./Restore.tsx";
import { useMachineApi } from "./session.tsx";
import setup from "./Setup.module.css";
import { listSpaces, type PageWay } from "./spaces.ts";
import css from "./WayOut.module.css";

const styles = classes(css, ["error", "folder", "status", "way"]);
const buttons = classes(setup, ["primary", "secondary"]);

export function WayOut({
  space,
  folder,
  action,
  name,
  primary = false,
  onDone,
  onChanged,
  onOffered,
}: {
  readonly space: string;
  /** The folder as the list shows it: the entry the button is for. */
  readonly folder: string;
  readonly action: PageWay;
  readonly name: string | undefined;
  /** The button is the one thing to do where it stands. */
  readonly primary?: boolean;
  /** The space is served now: open, or read-only. */
  readonly onDone: (answer: WayOutAnswer) => void;
  /** The space may be in another state than the place shows: it reads the space again. */
  readonly onChanged: () => void;
  /** Restore's question is asked by the place, where the restore does not take it away. */
  readonly onOffered?: (offer: RestoreOffer) => void;
}) {
  const t = useT();
  const api = useMachineApi();
  const failure = useFailure();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [offer, setOffer] = useState<RestoreOffer | undefined>();
  const named = name ?? t("wayOut.theSpace");

  const press = () => {
    if (working) return;
    setWorking(true);
    setError(undefined);
    if (action === "restore") {
      api.restoreOffer(space, folder).then(
        (offered) => {
          setWorking(false);
          if (onOffered === undefined) setOffer(offered);
          else onOffered(offered);
        },
        (failed: unknown) => {
          setWorking(false);
          setError(failure(failed, t("wayOut.failed")));
        },
      );
      return;
    }
    api.wayOut(action, space, folder).then(
      (answer) => {
        if (answer.state === "open" || answer.state === "read_only") {
          onDone(answer);
          return;
        }
        // Answered, and still not open: the button comes back, and the place reads what the
        // service says of the space now.
        setWorking(false);
        setError(t("wayOut.still"));
        onChanged();
      },
      async (failed: unknown) => {
        const said = failure(failed, t("wayOut.failed"));
        // Its answer may have been lost after it worked: the button comes back only while the
        // service says the space is still in the state it is for.
        const still = await listSpaces(api).then(
          (list) =>
            [...list.spaces, ...list.unopened].some(
              (s) => s.id === space && s.folder === folder && s.action === action,
            ),
          () => false,
        );
        if (!still) {
          onChanged();
          return;
        }
        setWorking(false);
        setError(said);
      },
    );
  };

  return (
    <div className={styles.way} data-part="way-out" data-way={action}>
      <Button
        className={primary ? buttons.primary : buttons.secondary}
        isDisabled={working}
        onPress={press}
      >
        {t("wayOut.action", { action })}
      </Button>
      <p className={styles.status} role="status" dir="auto">
        {working ? t("wayOut.working", { action, name: named }) : null}
      </p>
      {error === undefined ? null : (
        <p className={styles.error} role="alert" dir="auto">
          {withFolders(error)}
        </p>
      )}
      {offer === undefined ? null : (
        <RestoreDialog
          space={space}
          folder={folder}
          name={name}
          offer={offer}
          onDone={onDone}
          onClose={() => {
            setOffer(undefined);
          }}
        />
      )}
    </div>
  );
}

/**
 * The service's words with each folder in them marked as this machine's, kept left to right. The
 * parentheses around a folder are the words', not the folder's.
 */
export function withFolders(text: string): ReactNode[] {
  return text.split(/([^\s()]*[\\/][^\s()]*)/u).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className={styles.folder} data-machine="" dir="ltr">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
