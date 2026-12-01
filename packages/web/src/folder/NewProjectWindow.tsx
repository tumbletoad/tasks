// A new project's window: a project's frame before the project exists. Its name, where it goes (the
// path, and In to change it) and, if the person asks for it, its folder, which names it when no name
// is typed. One write makes it; the page then opens the new project, or the one already there by
// that name, and says so. A project that lands in an archived one (archived while the window was
// open) is out of sight: the toast says where and offers its Unarchive.
import { useNavigate } from "@tanstack/react-router";
import { useContext, useState, type SyntheticEvent } from "react";
import { trail } from "@ttasks/client/store";
import { useUnarchive } from "../app/Archived.tsx";
import { classes } from "../app/css.ts";
import { useFocusOnOpen } from "../app/focus.ts";
import setup from "../app/Setup.module.css";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import type { Live } from "../live.ts";
import { useLive } from "../store/hooks.ts";
import { Fact } from "../task/Facts.tsx";
import { pathText } from "../task/PlacePath.tsx";
import { PlacePicker } from "../task/PlacePicker.tsx";
import pickerCss from "../task/Picker.module.css";
import taskCss from "../task/Task.module.css";
import { formClass, WindowFrame, WindowOverlay } from "../window/Window.tsx";
import { chosenFolder } from "./chooser.ts";
import { refusalText } from "./FolderDialog.tsx";
import type { FolderLook } from "./FolderField.tsx";
import { OptionalFolder } from "./OptionalFolder.tsx";
import { useFolderWrites } from "./writes.ts";

const task = classes(taskCss, ["titleEdit", "facts", "strip", "button"]);
const sheet = classes(setup, ["error"]);
const picker = classes(pickerCss, ["pill"]);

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

export function NewProjectWindow({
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
  const state = useLive();
  const writes = useFolderWrites();
  const say = useToast();
  const unarchive = useUnarchive();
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
  const where =
    place === undefined
      ? t("place.top")
      : pathText(
          trail(state.nodes, place).map((node) => node.title),
          0,
          t,
        );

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
          // The project is opened next: the toast outlives that change of view.
          if (written.result === "no_change") {
            say(t("place.exists", { project: made.name }), undefined, { outlivesView: true });
          }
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
    <WindowOverlay label={t("project.new")} id="new-project" onClose={onClose} fit>
      {/* One form, so Enter in the name or the folder adds the project. */}
      <form className={formClass} onSubmit={submit} aria-busy={busy}>
        <WindowFrame
          id="new-project"
          start={nameField}
          path={<span dir="auto">{where}</span>}
          onClose={onClose}
          headingLabel={t("project.new")}
          heading={
            <span className={task.titleEdit}>
              <input
                ref={nameField}
                type="text"
                data-part="new-project-name"
                data-rest=""
                aria-label={t("project.name")}
                placeholder={t("project.namePlaceholder")}
                value={named}
                maxLength={120}
                readOnly={busy}
                dir="auto"
                onChange={(event) => {
                  setName(event.target.value);
                  setError(undefined);
                }}
              />
            </span>
          }
          title={null}
          main={
            <>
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
            </>
          }
          side={
            <dl className={task.facts} aria-label={t("fact.label")} data-editable="" inert={busy}>
              <Fact label={t("project.place")}>
                <PlacePicker
                  label={t("project.place")}
                  value={place}
                  onChange={setPlace}
                  className={picker.pill}
                  name={t("fact.control", { label: t("project.place"), value: where })}
                >
                  <span dir="auto">{where}</span>
                </PlacePicker>
              </Fact>
            </dl>
          }
          foot={
            <div className={task.strip}>
              <button type="submit" className={task.button} data-default="" aria-disabled={busy}>
                {t("project.add")}
              </button>
            </div>
          }
        />
      </form>
    </WindowOverlay>
  );
}
