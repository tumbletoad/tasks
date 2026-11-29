// New project on a tree space: its name and where it goes, at the top or inside any live project,
// done. The page then opens the new project, where its folder can be chosen.
import { useNavigate } from "@tanstack/react-router";
import { useContext, useId, useState, type SyntheticEvent } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { classes } from "../app/css.ts";
import setup from "../app/Setup.module.css";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { arrival } from "./AddProject.tsx";
import { refusalText } from "./FolderDialog.tsx";
import { PlacePicker } from "../task/PlacePicker.tsx";
import { useFolderWrites } from "./writes.ts";

const sheet = classes(setup, [
  "actions",
  "dialog",
  "error",
  "field",
  "form",
  "input",
  "label",
  "modal",
  "overlay",
  "primary",
  "quiet",
  "title",
]);

export function NewProjectIn({
  space,
  parent,
  onClose,
}: {
  readonly space: string;
  /** The project it goes in unless the person chooses another; none: the top level. */
  readonly parent: string | undefined;
  readonly onClose: () => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { live } = useContext(Session);
  const writes = useFolderWrites();
  const nameId = useId();
  const [name, setName] = useState("");
  const [place, setPlace] = useState(parent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const heading = t("project.new");

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    if (name.trim() === "") {
      setError(t("project.needsName"));
      return;
    }
    setBusy(true);
    setError(undefined);
    writes.addProject({ name, ...(place === undefined ? {} : { area: place }) }).then(
      async (written) => {
        onClose();
        const made = written.project;
        if (made === undefined || !(await arrival(live, made.id))) return;
        void navigate({ to: "/s/$space/project/$project", params: { space, project: made.id } });
      },
      (failed: unknown) => {
        setError(refusalText(failed, t("project.notAdded")));
        setBusy(false);
      },
    );
  };

  return (
    <ModalOverlay
      className={sheet.overlay}
      isOpen
      isDismissable
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <Modal className={sheet.modal}>
        <Dialog className={sheet.dialog} aria-label={heading}>
          <form className={sheet.form} onSubmit={submit} aria-busy={busy}>
            <Heading slot="title" level={2} className={sheet.title} dir="auto">
              {heading}
            </Heading>
            <div className={sheet.field}>
              <label className={sheet.label} htmlFor={nameId}>
                {t("project.name")}
              </label>
              <input
                id={nameId}
                type="text"
                className={sheet.input}
                value={name}
                maxLength={120}
                dir="auto"
                autoFocus
                onChange={(event) => {
                  setName(event.target.value);
                  setError(undefined);
                }}
              />
            </div>
            <div className={sheet.field}>
              <span className={sheet.label} aria-hidden="true">
                {t("place.in")}
              </span>
              <PlacePicker
                label={t("place.in")}
                value={place}
                onChange={setPlace}
                isDisabled={busy}
              />
            </div>
            {error === undefined ? null : (
              <p className={sheet.error} role="alert" data-machine="">
                {error}
              </p>
            )}
            <div className={sheet.actions}>
              <Button type="submit" className={sheet.primary} isDisabled={busy}>
                {t("project.add")}
              </Button>
              <Button className={sheet.quiet} onPress={onClose}>
                {t("folder.cancel")}
              </Button>
            </div>
          </form>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
