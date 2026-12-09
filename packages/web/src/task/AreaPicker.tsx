// The area and project control: a pill button with the area's dot that opens a
// type-ahead over the tree (PlaceList), which speaks of projects only. Typing filters the projects; the arrows move in
// the list while focus stays in the field, Enter or a click moves the task. The first choice is
// what Enter takes, so a live area whose name is close to what was typed comes first and a typo
// lands in the area meant. A name no area has is offered as a new area below it, and archived areas
// and projects come last, marked. Escape closes, and focus returns to the pill. "No project" takes
// the task out of every project. A task's window opens it from the task's reference in its path
// instead of a pill.
import { useContext, useMemo, useState, type ReactNode } from "react";
import { Button, DialogTrigger, Popover } from "react-aria-components";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { groupingChange, unfiledChange } from "../edit/change.ts";
import { useEdits } from "../edit/useEdits.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { archivedGroup, areaSlots } from "@ttasks/client/today";
import { useT } from "../i18n/intl.tsx";
import { useLive } from "../store/hooks.ts";
import { topLevel, trail, type TaskRow } from "@ttasks/client/store";
import { closeName, sameName } from "./areaNames.ts";
import {
  PlaceList,
  pickerStyles as styles,
  treePlaces,
  usePlaceFilter,
  type TreePlace,
} from "./PlaceList.tsx";
import { PlacePath, pathText } from "./PlacePath.tsx";
import { surfaceMotion } from "../theme/motion.ts";

/** The words of the control: a space has projects only. */
const w = {
  label: "fact.project",
  search: "place.search",
  empty: "place.empty",
  new: "place.new",
  none: "place.none",
  fact: "fact.project",
  notAdded: "project.notAdded",
  addedNotMoved: "place.addedNotMoved",
} as const;

/** The choice that makes a new area of what was typed. */
const NEW_AREA = "new-area";

/** An area's longest name. */
const AREA_NAME = 120;

export function AreaPicker({
  task,
  trigger,
}: {
  readonly task: TaskRow;
  /** The button that opens the list in place of the pill: its look, its face and its name. */
  readonly trigger?: {
    readonly className: string;
    readonly label: string;
    readonly children: ReactNode;
  };
}) {
  const t = useT();
  const say = useToast();
  const { api } = useContext(Session);
  const edits = useEdits();
  const state = useLive();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const contains = usePlaceFilter(t);
  const slots = useMemo(() => areaSlots(state.nodes), [state.nodes]);
  const areas = useMemo(() => topLevel(state.nodes), [state.nodes]);
  const choices = useMemo(() => treePlaces(state.nodes, slots, t), [state.nodes, slots, t]);
  // The top is a place too, named as the pill names a task in no project.
  const top = useMemo((): TreePlace | undefined => {
    const space = [...state.nodes.values()].find((n) => n.kind === "space");
    if (space === undefined) return undefined;
    const text = t("place.none");
    return { id: space.id, text, area: { id: space.id, title: text }, slot: 0 };
  }, [state.nodes, t]);
  // A slash would make the name an area and a project.
  const name = typed.replaceAll("/", " ").trim();
  // The areas the name likely means are shown whatever the filter's spelling: the same name, then a
  // close one. The live ones come first; an archived one stays with the archived ones, last. A new
  // area is offered unless an area has the name, since making it would give that one.
  const near =
    name === ""
      ? []
      : [
          ...areas.filter((a) => sameName(a.title, name)),
          ...areas.filter((a) => closeName(a.title, name)),
        ];
  const meant = near.filter((a) => a.state !== "archived");
  const first = new Set(meant.map((a) => a.id));
  const listed = new Set(near.map((a) => a.id));
  const named =
    name !== "" &&
    (areas.some((a) => sameName(a.title, name)) || (top !== undefined && sameName(top.text, name)));
  const items: readonly TreePlace[] = [
    ...meant.flatMap((a) => choices.find((c) => c.id === a.id) ?? []),
    ...(top === undefined ? [] : [top]),
    ...choices.filter((c) => c.archived !== true && !first.has(c.id)),
    // A slash names a path to find, not a new project's name.
    ...(name === "" || named || typed.includes("/")
      ? []
      : [
          {
            id: NEW_AREA,
            text: t(w.new, { name }),
            area: { id: NEW_AREA, title: name },
            slot: 0,
            adds: true,
          },
        ]),
    ...choices.filter((c) => c.archived === true),
  ];
  const filter = (text: string, input: string, node: { readonly key: unknown }) =>
    node.key === NEW_AREA || listed.has(String(node.key)) || contains(text, input);

  /**
   * Makes the area as the command line does, then moves the task into it from what the person saw
   * when they chose (`seen`): a filing made elsewhere meanwhile is a conflict, never overwritten.
   */
  const addArea = (title: string, seen: string | undefined) => {
    edits
      .write(
        (request) =>
          api.client.group.manage({
            action: "create",
            path: title,
            request_id: request,
          }),
        () => undefined,
        // The page has no way to take an area away.
        { undo: true },
      )
      .then(
        (result) => {
          const made = result.project;
          if (made === undefined) return;
          // An answer that could not read the name back names none: the one typed.
          const name = made.name ?? title;
          // The new area is a step of its own, and the move another: Undo takes back the move, and
          // then the area.
          edits.edit(task, groupingChange({ id: made.id, title: name }, undefined), {
            base: seen,
            refused: (why) => ({ id: w.addedNotMoved, values: { name, why } }),
          });
        },
        (failed: unknown) => {
          say(refusalText(failed, t(w.notAdded)));
        },
      );
  };

  const path = trail(state.nodes, task.parent);
  const titles = path.map((node) => node.title);
  const [area] = path;
  const project = path.length > 1 ? path.at(-1) : undefined;
  const slot = area === undefined ? undefined : slots.get(area.id);
  const shown = area === undefined ? undefined : pathText(titles, 0, t);
  // A task stays in its area or project when that is archived: the pill says so.
  const shelved = archivedGroup(area, project) !== undefined;
  const current = task.parent;
  const take = (key: unknown) => {
    const choice = items.find((c) => c.id === key);
    const seen = edits.seen(task, ["under"]);
    setOpen(false);
    setTyped("");
    if (choice === undefined || choice.id === current) return;
    if (choice.id === NEW_AREA) addArea(choice.area.title, seen);
    else if (choice.id === top?.id) edits.edit(task, unfiledChange(choice.id));
    else edits.edit(task, groupingChange(choice.area, choice.project, choice.text));
  };
  return (
    <DialogTrigger
      isOpen={open}
      onOpenChange={(isOpen) => {
        setOpen(isOpen);
        if (!isOpen) setTyped("");
      }}
    >
      {trigger === undefined ? (
        <Button
          className={shown === undefined ? `${styles.pill} ${styles.empty}` : styles.pill}
          data-part="area"
          aria-label={t("fact.control", {
            label: t(w.fact),
            value:
              shown === undefined
                ? t(w.none)
                : shelved
                  ? t("area.archivedName", { name: shown })
                  : shown,
          })}
        >
          {area === undefined ? null : (
            <span className={`${styles.dot} slot-${String(slot ?? 1)}`} aria-hidden="true" />
          )}
          {shown === undefined ? <span>{t(w.none)}</span> : <PlacePath titles={titles} />}
          {shelved ? (
            <span className={styles.mark} aria-hidden="true">
              {t("area.archived")}
            </span>
          ) : null}
        </Button>
      ) : (
        <Button className={trigger.className} data-part="area" aria-label={trigger.label}>
          {trigger.children}
        </Button>
      )}
      <Popover ref={surfaceMotion} className={styles.popover} placement="bottom start">
        <PlaceList
          label={t(w.label)}
          search={t(w.search)}
          empty={t(w.empty)}
          items={items}
          current={current}
          typed={typed}
          onTyped={setTyped}
          filter={filter}
          maxLength={AREA_NAME}
          onTake={take}
        />
      </Popover>
    </DialogTrigger>
  );
}
