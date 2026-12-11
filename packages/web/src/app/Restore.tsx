// Restore, for a space whose database file is damaged: the service names the backup a restore in
// place would take (first a new backup of all the file still holds), the person agrees to that
// backup by its date, and only then is it restored. A backup that does not restore brings the
// question back for the one before it, never further back than the person agreed to without
// asking. The dialog then says what happened, and opens the space. When the answer is lost, or
// says the space did not open, the service's list says what is true.
import { useState } from "react";
import { Button, Dialog, Modal, ModalOverlay } from "react-aria-components";
import { Refused, type RestoreOffer, type WayOutAnswer } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { dimMotion } from "../theme/motion.ts";
import { classes } from "./css.ts";
import { useFailure } from "./failure.ts";
import { withFolders } from "./folders.tsx";
import { useMachineApi } from "./session.tsx";
import setup from "./Setup.module.css";
import { commandWord, listSpaces } from "./spaces.ts";
import css from "./WayOut.module.css";

const styles = classes(css, ["asked", "error", "status", "title", "words"]);
const sheet = classes(setup, ["dialog", "modal", "overlay", "lead", "primary", "secondary"]);

type Step =
  | { readonly kind: "asking"; readonly offer: RestoreOffer; readonly refused?: RestoreOffer }
  | { readonly kind: "working"; readonly offer: RestoreOffer }
  | { readonly kind: "done"; readonly offer: RestoreOffer; readonly answer: WayOutAnswer }
  /** `changed`: the space may be in another state than the place shows. */
  | { readonly kind: "failed"; readonly said: string; readonly changed?: true };

/** A refusal that says the backup it was given does not restore. */
const doesNotRestore = (error: unknown): boolean =>
  error instanceof Refused && error.data["reason"] === "backup_damaged";

export function RestoreDialog({
  space,
  folder,
  name,
  offer,
  onDone,
  onChanged,
  onClose,
}: {
  readonly space: string;
  /** The folder as the list shows it. */
  readonly folder: string;
  readonly name: string | undefined;
  /** The backup the service named when Restore was pressed. */
  readonly offer: RestoreOffer;
  /** The space is open again. */
  readonly onDone: (answer: WayOutAnswer) => void;
  /** The space may be in another state than the place shows: it reads the space again. */
  readonly onChanged: () => void;
  /** Closed without a restore. */
  readonly onClose: () => void;
}) {
  const t = useT();
  const api = useMachineApi();
  const failure = useFailure();
  const [step, setStep] = useState<Step>({ kind: "asking", offer });
  const named = name ?? t("wayOut.theSpace");
  const kept = `${folder}.replaced-`;
  const at = (made: RestoreOffer) => ({ at: made.madeAt });

  /** The answer was lost: the list says whether the space was restored, and so open now. */
  const settle = async (chosen: RestoreOffer, said: string) => {
    const now = await listSpaces(api).then(
      (list) => list.spaces.find((s) => s.id === space && s.folder === folder),
      () => undefined,
    );
    if (now?.state === "open") {
      setStep({ kind: "done", offer: chosen, answer: { id: space, state: "open" } });
    } else if (now === undefined || now.action === "restore") {
      setStep({ kind: "failed", said });
    } else {
      setStep({ kind: "failed", said: t("wayOut.still"), changed: true });
    }
  };

  const restore = (chosen: RestoreOffer) => {
    setStep({ kind: "working", offer: chosen });
    api.restore(space, folder, chosen.backup).then(
      (answer) => {
        if (answer.state === "open") setStep({ kind: "done", offer: chosen, answer });
        else setStep({ kind: "failed", said: t("wayOut.still"), changed: true });
      },
      async (error: unknown) => {
        if (!(error instanceof Refused)) {
          await settle(chosen, failure(error, t("wayOut.failed")) ?? "");
          return;
        }
        if (!doesNotRestore(error)) {
          setStep({ kind: "failed", said: failure(error, t("wayOut.failed")) ?? "" });
          return;
        }
        // The one before it, asked again by its own date.
        try {
          const older = await api.restoreOffer(space, folder, chosen.backup);
          setStep({ kind: "asking", offer: older, refused: chosen });
        } catch (failed) {
          setStep({ kind: "failed", said: failure(failed, t("wayOut.failed")) ?? "" });
        }
      },
    );
  };

  const close = () => {
    if (step.kind === "working") return;
    if (step.kind === "done") onDone(step.answer);
    else if (step.kind === "failed" && step.changed === true) onChanged();
    else onClose();
  };

  return (
    <ModalOverlay
      ref={dimMotion}
      className={sheet.overlay}
      isOpen
      isDismissable={step.kind !== "working"}
      isKeyboardDismissDisabled={step.kind === "working"}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Modal className={sheet.modal}>
        <Dialog
          className={sheet.dialog}
          role="alertdialog"
          aria-label={t("restore.title", { name: named })}
          data-part="restore"
          data-step={step.kind}
        >
          <p className={styles.title} dir="auto">
            {t("restore.title", { name: named })}
          </p>
          {step.kind === "asking" ? (
            <>
              <div className={styles.words}>
                {step.refused === undefined ? null : (
                  <p className={sheet.lead} dir="auto">
                    {t("restore.refused", at(step.refused))}
                  </p>
                )}
                <p className={sheet.lead} dir="auto">
                  {step.offer.whole
                    ? t("restore.whole", at(step.offer))
                    : step.offer.readable
                      ? t("restore.readable", at(step.offer))
                      : t("restore.older", {
                          ...at(step.offer),
                          space: name === undefined ? space : commandWord(name, space),
                        })}
                </p>
                <p className={sheet.lead} dir="auto">
                  {withFolders(t("restore.kept", { kept }))}
                </p>
              </div>
              <div className={styles.asked}>
                <Button className={sheet.secondary} onPress={close}>
                  {t("restore.cancel")}
                </Button>
                <Button
                  className={sheet.primary}
                  data-part="restore-confirm"
                  onPress={() => {
                    restore(step.offer);
                  }}
                >
                  {t("restore.confirm")}
                </Button>
              </div>
            </>
          ) : null}
          <p className={styles.status} role="status" dir="auto">
            {step.kind === "working" ? t("restore.working", { name: named }) : null}
          </p>
          {step.kind === "done" ? (
            <>
              <p className={sheet.lead} dir="auto">
                {withFolders(
                  t("restore.done", {
                    name: named,
                    holds: step.offer.whole ? "whole" : step.offer.readable ? "readable" : "older",
                    ...at(step.offer),
                    kept: step.answer.replaced ?? `${kept}…`,
                  }),
                )}
              </p>
              <div className={styles.asked}>
                <Button className={sheet.primary} autoFocus onPress={close}>
                  {t("restore.open", { name: named })}
                </Button>
              </div>
            </>
          ) : null}
          {step.kind === "failed" ? (
            <>
              <p className={styles.error} role="alert" dir="auto">
                {withFolders(step.said)}
              </p>
              <div className={styles.asked}>
                <Button className={sheet.secondary} autoFocus onPress={close}>
                  {t("restore.close")}
                </Button>
              </div>
            </>
          ) : null}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
