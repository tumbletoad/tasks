// Forget, for a space entry that is not open: it asks once, saying that the entry only leaves this
// computer's list and that no folder, file or backup is touched, then takes it off
// (`space/forget`). The place reads its spaces again afterwards, and the entry is gone from it.
import { useState } from "react";
import { Button, Dialog, Modal, ModalOverlay } from "react-aria-components";
import { Refused } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { dimMotion } from "../theme/motion.ts";
import { classes } from "./css.ts";
import { useFailure } from "./failure.ts";
import { withFolders } from "./folders.tsx";
import { useMachineApi } from "./session.tsx";
import setup from "./Setup.module.css";
import css from "./WayOut.module.css";

const styles = classes(css, ["asked", "error", "title"]);
const sheet = classes(setup, ["dialog", "modal", "overlay", "lead", "primary", "secondary"]);

/** The entry Forget is for: its space, and its folder as the list shows it. */
export interface ForgetEntry {
  readonly space: string;
  readonly folder: string;
  readonly name: string | undefined;
}

/**
 * The button. It asks in a dialog of its own, or, where it stands in a popover that a dialog
 * cannot stand above, through `onAsk`: the place closes the popover and asks.
 */
export function Forget({
  entry,
  onForgotten,
  onAsk,
}: {
  readonly entry: ForgetEntry;
  /** The entry left the list, or is no longer one Forget is for: the place reads it again. */
  readonly onForgotten: () => void;
  readonly onAsk?: ((entry: ForgetEntry) => void) | undefined;
}) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button
        className={sheet.secondary}
        data-part="space-forget"
        aria-label={t("forget.for", {
          name: entry.name ?? t("wayOut.theSpace"),
          folder: entry.folder,
        })}
        onPress={() => {
          if (onAsk === undefined) setAsking(true);
          else onAsk(entry);
        }}
      >
        {t("forget.action")}
      </Button>
      {asking ? (
        <ForgetDialog
          entry={entry}
          onForgotten={onForgotten}
          onClose={() => {
            setAsking(false);
          }}
        />
      ) : null}
    </>
  );
}

/** The question, and the forget once the person agreed. */
export function ForgetDialog({
  entry,
  onForgotten,
  onClose,
}: {
  readonly entry: ForgetEntry;
  readonly onForgotten: () => void;
  /** Closed: forgotten, or not. */
  readonly onClose: () => void;
}) {
  const t = useT();
  const api = useMachineApi();
  const failure = useFailure();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const title = t("forget.title", {
    name: entry.name ?? t("wayOut.theSpace"),
    folder: entry.folder,
  });

  const forget = () => {
    setWorking(true);
    setError(undefined);
    api.forgetSpace(entry.space, entry.folder).then(
      () => {
        onClose();
        onForgotten();
      },
      (failed: unknown) => {
        setWorking(false);
        // No longer an entry that is not open: the place shows what it is now.
        if (failed instanceof Refused && failed.data["reason"] === "replaced") {
          onClose();
          onForgotten();
          return;
        }
        setError(failure(failed, t("forget.failed")));
      },
    );
  };

  return (
    <ModalOverlay
      ref={dimMotion}
      className={sheet.overlay}
      isOpen
      isDismissable={!working}
      isKeyboardDismissDisabled={working}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal className={sheet.modal}>
        <Dialog className={sheet.dialog} role="alertdialog" aria-label={title} data-part="forget">
          <p className={styles.title} dir="auto">
            {withFolders(title)}
          </p>
          <p className={sheet.lead} dir="auto">
            {t("forget.words")}
          </p>
          {error === undefined ? null : (
            <p className={styles.error} role="alert" dir="auto">
              {withFolders(error)}
            </p>
          )}
          <div className={styles.asked}>
            <Button className={sheet.secondary} isDisabled={working} onPress={onClose}>
              {t("forget.cancel")}
            </Button>
            <Button
              className={sheet.primary}
              data-part="forget-confirm"
              isDisabled={working}
              onPress={forget}
            >
              {t("forget.action")}
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
