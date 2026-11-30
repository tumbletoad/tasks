// New project: its name, where it goes (at the top or inside any live project) and,
// if the person asks for it, its folder, which names it when no name is typed. One write makes it; the
// page then opens the new project, or the one already there by that name, and says so. A project
// that lands in an archived one (archived while the dialog was open) is out of sight: the toast
// says where and offers its Unarchive.
import { useNavigate } from "@tanstack/react-router";
import { useContext, useId, useState, type SyntheticEvent } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { classes } from "../app/css.ts";
import { useFocusOnOpen } from "../app/focus.ts";
import setup from "../app/Setup.module.css";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { trail } from "@ttasks/client/store";
import { useUnarchive } from "../app/Archived.tsx";
import { useToast } from "../app/frame.ts";
import type { Live } from "../live.ts";
import { chosenFolder } from "./chooser.ts";
import { refusalText } from "./FolderDialog.tsx";
import type { FolderLook } from "./FolderField.tsx";
import { OptionalFolder } from "./OptionalFolder.tsx";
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

/** How long the page waits for the feed to bring a new project before it stays where it is. */
const ARRIVE_MS = 10_000;

/** Whether the feed brought the new project within `ARRIVE_MS`. */
function arrival(live: Live, project: string): Promise<boolean> {
  const here = () => live.getState().nodes.has(project);
  if (here()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      stop();
      resolve(false);
    }, ARRIVE_MS);
    const stop = live.onChanges(() => {
      if (!here()) return;
      clearTimeout(timer);
      stop();
      resolve(true);
    });
  });
}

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
  const { api, live } = useContext(Session);
  const writes = useFolderWrites();
  const say = useToast();
  const unarchive = useUnarchive();
  const nameId = useId();
  const nameField = useFocusOnOpen<HTMLInputElement>();
  const [name, setName] = useState<string>();
  const [place, setPlace] = useState(parent);
  const [text, setText] = useState("");
  const [look, setLook] = useState<FolderLook>();
  const folder = chosenFolder(text);
  const named = name ?? (look?.text === text ? look.exact?.name : undefined) ?? "";
  // Sent before the chooser has read the folder, the name is still the folder's own.
  const own = folder?.split(/[\\/]/u).findLast((part) => part !== "") ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const heading = t("project.new");

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    const sent = named.trim() === "" ? own : named;
    if (sent.trim() === "") {
      setError(t("project.needsName"));
      return;
    }
    setBusy(true);
    setError(undefined);
    writes
      .addProject({
        name: sent,
        ...(place === undefined ? {} : { area: place }),
        ...(folder === undefined ? {} : { folder }),
      })
      .then(
        async (written) => {
          onClose();
          const made = written.project;
          if (made === undefined) return;
          if (written.result === "no_change") say(t("place.exists", { project: made.name }));
          if (!(await arrival(live, made.id))) return;
          const shelved = trail(live.getState().nodes, made.id).find(
            (node) => node.state === "archived",
          );
          if (shelved !== undefined && written.result !== "no_change") {
            say(t("toast.projectAddedArchived", { name: made.name, area: shelved.title }), {
              label: { id: "archived.unarchiveArea", values: { area: shelved.title } },
              run: () => {
                void unarchive(shelved);
              },
            });
          }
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
                value={named}
                maxLength={120}
                dir="auto"
                ref={nameField}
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
            <OptionalFolder
              api={api}
              value={text}
              look={look}
              onChange={(value) => {
                setText(value);
                setError(undefined);
              }}
              onLook={setLook}
              isDisabled={busy}
            />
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
