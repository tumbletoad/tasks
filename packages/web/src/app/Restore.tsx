// Restore, for a space whose database file is damaged: the service names the backup a restore in
// place would take (first a new backup of all the file still holds), the person agrees to that
// backup by its date, and only then is it restored. A backup that does not restore brings the
// question back for the one before it, never further back than the person agreed to without
// asking. When none restores, it restores nothing and names the rescue. The dialog then says what
// happened, and opens the space. When the answer is lost, the service's list says what is true once
// the space stops opening; when the service cannot be reached, the dialog says it does not know.
import { useEffect, useRef, useState } from "react";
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

/** A refusal for `reason`, a fixed word of the service's. */
const refusedFor = (error: unknown, reason: string): boolean =>
  error instanceof Refused && error.data["reason"] === reason;

/** How often a lost answer's space is read again while it opens. */
const OPENING_MS = 1000;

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
  const spaceWord = name === undefined ? space : commandWord(name, space);
  const shown = useRef(true);
  useEffect(
    () => () => {
      shown.current = false;
    },
    [],
  );

  /**
   * The answer was lost: once the space no longer opens, the list says whether it was restored. A
   * space still damaged was not; a service that does not answer leaves it unknown.
   */
  const settle = async (chosen: RestoreOffer, said: string) => {
    for (;;) {
      const now = await listSpaces(api).then(
        (list) => ({
          space: [...list.spaces, ...list.unopened].find(
            (s) => s.id === space && s.folder === folder,
          ),
        }),
        () => undefined,
      );
      if (!shown.current) return;
      if (now === undefined) {
        setStep({ kind: "failed", said: t("restore.unsure", { name: named }), changed: true });
        return;
      }
      const { state, action } = now.space ?? {};
      if (state === "opening") {
        await new Promise((done) => setTimeout(done, OPENING_MS));
        continue;
      }
      if (state === "open") {
        setStep({ kind: "done", offer: chosen, answer: { id: space, state: "open" } });
      } else if (action === "restore") {
        setStep({ kind: "failed", said });
      } else {
        setStep({ kind: "failed", said: t("wayOut.still"), changed: true });
      }
      return;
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
        if (!refusedFor(error, "backup_damaged")) {
          setStep({ kind: "failed", said: failure(error, t("wayOut.failed")) ?? "" });
          return;
        }
        // The one before it, asked again by its own date.
        try {
          const older = await api.restoreOffer(space, folder, chosen.backup);
          setStep({ kind: "asking", offer: older, refused: chosen });
        } catch (failed) {
          setStep({
            kind: "failed",
            said: refusedFor(failed, "no_backup")
              ? t("restore.none", { name: named, space: spaceWord })
              : (failure(failed, t("wayOut.failed")) ?? ""),
          });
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
                    : t("restore.older", { ...at(step.offer), space: spaceWord })}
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
                    whole: step.offer.whole ? "yes" : "no",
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
