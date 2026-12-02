// Finishing a task with open subtasks asks first: it names the first three open ones, nearest first,
// and counts the rest, then offers Cancel, this task alone, or this task and all its subtasks.
// Enter takes "all", Escape cancels. At a narrow width the buttons stack with Cancel last.
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import type { TaskRow } from "@ttasks/client/store";
import { classes } from "../app/css.ts";
import setup from "../app/Setup.module.css";
import { useT } from "../i18n/intl.tsx";
import css from "./FinishDialog.module.css";
import { dimMotion, windowMotion } from "../theme/motion.ts";

const sheet = classes(setup, [
  "dialog",
  "lead",
  "modal",
  "overlay",
  "primary",
  "secondary",
  "title",
]);
const styles = classes(css, ["actions", "cancel", "open", "wide"]);

/** How many open subtasks the dialog names; the rest it counts. */
const NAMED = 3;

export function FinishDialog({
  task,
  open,
  onChoose,
  onCancel,
}: {
  readonly task: Pick<TaskRow, "ref" | "title">;
  /** The open subtasks at any depth, nearest first. */
  readonly open: readonly Pick<TaskRow, "id" | "ref" | "title">[];
  readonly onChoose: (subtasks: "only" | "all") => void;
  readonly onCancel: () => void;
}) {
  const t = useT();
  const title = t("finish.title", { ref: task.ref, title: task.title });
  const more = open.length - NAMED;
  return (
    <ModalOverlay
      ref={dimMotion}
      className={sheet.overlay}
      isOpen
      isDismissable
      onOpenChange={(isOpen) => {
        if (!isOpen) onCancel();
      }}
    >
      <Modal ref={windowMotion} className={`${sheet.modal} ${styles.wide}`}>
        <Dialog
          className={sheet.dialog}
          role="alertdialog"
          aria-label={title}
          data-part="finish-dialog"
        >
          <Heading slot="title" level={2} className={sheet.title} dir="auto">
            {title}
          </Heading>
          <p className={sheet.lead}>{t("finish.lead", { count: open.length })}</p>
          <ul className={styles.open} data-part="finish-open">
            {open.slice(0, NAMED).map((sub) => (
              <li key={sub.id} dir="auto">
                {sub.ref} {sub.title}
              </li>
            ))}
            {more > 0 ? <li>{t("finish.more", { count: more })}</li> : null}
          </ul>
          <div className={styles.actions}>
            <Button
              className={`${sheet.secondary} ${styles.cancel}`}
              slot="close"
              data-part="finish-cancel"
            >
              {t("finish.cancel")}
            </Button>
            <Button
              className={sheet.secondary}
              data-part="finish-only"
              onPress={() => {
                onChoose("only");
              }}
            >
              {t("finish.only")}
            </Button>
            <Button
              className={sheet.primary}
              data-part="finish-all"
              autoFocus
              onPress={() => {
                onChoose("all");
              }}
            >
              {t("finish.all")}
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
