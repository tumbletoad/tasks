// The sidebar, top to bottom and without headings: the space switcher; Today, Inbox and Open, then
// More, which opens in place to the other lists of tasks; after a gap the pages that are not lists;
// the projects after a gap, Archived when the space has archived projects, and Settings at the foot.
// The views, the projects and Archived scroll between the switcher and the foot, so the foot stays in
// sight however long the tree is. Every view is always there, each in its fixed place, while the
// page loads, after an error, in an empty space and in the narrow drawer: people find these by
// position, so an entry that came and went with its content would break that. Counts sit at the
// inline end of each list of open tasks; a count is part of its link's name ("Waiting, 2 tasks"). A
// list that holds nothing shows no count and a quieter label, and its name says so ("Inbox, no
// tasks"). More opens when the person goes to one of its lists (Shell.tsx), and stays open or
// closed as the person leaves it. Closed, it shows no count; it carries the Trash's mark for what
// agents moved there, and when it holds the page on screen it is the way back to it and says so.
//
// The projects are the space's tree, at whatever depth it has. Each lists the projects beneath it
// unless it is folded: projects that opened and closed with a page would move every entry below
// them, so only the person's own click on a fold button does. Three levels are laid out; below
// that a project starts folded. Each project counts the open tasks of everything under it, quietly,
// and a folded one keeps its count. A name the sidebar cuts shows whole in a tip. New project sits
// in the foot beside Settings, and on each project at the top while the pointer or focus is on it,
// in place of its count so nothing beside it moves; on a touch screen always, after the count. An
// archived project leaves the tree for Archived, folded until the person opens it, named with the
// projects above it and with all it holds, where it keeps its count, so open work in it is never
// out of sight, and its page has the way back. When a newer version of the program is out, one
// quiet line above the foot's buttons says so and opens Settings > About: nothing else in the
// page announces it. While `g` waits for a view's letter, each view shows its letter where its
// count stands, and the project `g p` goes to shows its `p`. On a project, ↑ and ↓ go to the
// project above and below, as the side menu shows them.
import { Link, useParams, useRouter } from "@tanstack/react-router";
import {
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "react-aria-components";
import { useIntl } from "react-intl";
import { NewProjectWindow } from "../folder/NewProjectWindow.tsx";
import {
  groupCounts,
  isView,
  MENU,
  sidebarEntries,
  sidebarTree,
  VIEW_LABEL,
  viewCounts,
  type SidebarEntry,
  type ShelvedEntry,
  type TreeEntry,
  type View,
} from "@ttasks/client/today";
import { isUnder } from "@ttasks/client/store";
import { useT } from "../i18n/intl.tsx";
import { ChevronIcon, PlusIcon, SettingsIcon, ViewIcon } from "./Icons.tsx";
import { useLive } from "../store/hooks.ts";
import { showsNothing } from "../store/store.ts";
import css from "./Sidebar.module.css";
import { SpaceSwitcher } from "./SpaceSwitcher.tsx";
import { SettingsLink } from "./settings-address.tsx";
import { useMachine } from "./machine.ts";
import { goTo, keysOf, type ActionId } from "../keys/keymap.ts";
import { Going } from "../keys/waiting.ts";
import { offered, useUpdates } from "./updates.ts";
import { useMovedByOthers } from "../views/Trash.tsx";
import { linkWay, usePanel } from "../panel/context.ts";
import { isPanelKey } from "../panel/state.ts";
import { ContextMenu, useRowMenu } from "./ContextMenu.tsx";
import { useFolds, useMore } from "./folds.ts";
import { classes } from "./css.ts";
import { arrive, leave, moveWith } from "../theme/motion.ts";

const styles = classes(css, [
  "area",
  "children",
  "count",
  "dot",
  "fold",
  "foot",
  "gear",
  "hint",
  "item",
  "label",
  "list",
  "more",
  "offer",
  "offerAction",
  "scroll",
  "shelf",
  "sidebar",
]);

/** The one line that offers a newer version: it opens Settings > About. */
function UpdateOffer() {
  const t = useT();
  const version = offered(useUpdates(useMachine().api).view);
  if (version === null) return null;
  return (
    <SettingsLink section="about" className={styles.offer} data-part="update-offer">
      {t("updates.offer", { version })}
      <span className={styles.offerAction}>{t("updates.offerAction")}</span>
    </SettingsLink>
  );
}

/** A view stays the current item while it holds an expanded task (`?task=`). */
const IGNORE_TASK = { includeSearch: false } as const;

/**
 * The item's whole name as its tip, only while the sidebar cuts it. Set before the page's tip
 * reads it: React's listeners run before the document's.
 */
function tipIfCut(event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>): void {
  const item = event.currentTarget;
  const label = item.querySelector<HTMLElement>("[data-label]");
  if (label !== null && label.scrollWidth > label.clientWidth) {
    item.dataset["tip"] = label.textContent;
  } else delete item.dataset["tip"];
}

/** The letter after `g` that goes here, shown while `g` waits (Sidebar.module.css). */
function GoHint({ id }: { readonly id: ActionId }) {
  const letter = keysOf(id, useMachine().singleKeys)[0]?.key;
  if (!useContext(Going) || letter === undefined) return null;
  return (
    <kbd className={styles.hint} aria-hidden="true">
      {letter}
    </kbd>
  );
}

/** The projects the side menu shows, live and archived, in its order: folded ones are not. */
const projectLinks = (menu: Element): HTMLElement[] => [
  ...menu.querySelectorAll<HTMLElement>("li[data-node] > div > a"),
];

/** Where `g p` goes in a side menu: the project the page is on, else the first it shows. */
export function projectTarget(menu: Element | null | undefined): HTMLElement | undefined {
  if (menu === null || menu === undefined) return undefined;
  const links = projectLinks(menu);
  return links.find((link) => link.getAttribute("aria-current") === "page") ?? links[0];
}

/**
 * ↑ and ↓ on a project: to the project above or below, as the side menu shows them. The views
 * keep theirs: from a view, ↓ goes into its list (Shell.tsx).
 */
function toProject(event: KeyboardEvent<HTMLElement>): void {
  const down = event.key === "ArrowDown";
  if (!down && event.key !== "ArrowUp") return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const at = event.target;
  const links = projectLinks(event.currentTarget);
  if (!(at instanceof HTMLElement) || !links.includes(at)) return;
  event.preventDefault();
  links[links.indexOf(at) + (down ? 1 : -1)]?.focus();
}

/** A count beside a project: none while the rows are unknown or it holds nothing. */
function Count({ n }: { readonly n: number | undefined }) {
  const intl = useIntl();
  if (n === undefined || n === 0) return null;
  return (
    <span className={styles.count} aria-hidden="true">
      {intl.formatNumber(n)}
    </span>
  );
}

function ProjectLink({
  space,
  project,
  label,
  n,
  within = false,
}: {
  readonly space: string;
  readonly project: { readonly id: string; readonly title: string };
  /** The name shown, when it is not the project's alone. */
  readonly label?: string | undefined;
  readonly n: number | undefined;
  /** Folded away, it holds the page on screen: the way back to it. */
  readonly within?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const panel = usePanel();
  const name = label ?? project.title;
  const link = useRef<HTMLAnchorElement>(null);
  const dock = useDock(
    link,
    name,
    () => {
      void router.navigate({
        to: "/s/$space/project/$project",
        params: { space, project: project.id },
      });
    },
    panel === undefined
      ? undefined
      : () => {
          panel.open({ kind: "project", ref: project.id, title: project.title }, false);
        },
  );
  return (
    <>
      <Link
        ref={link}
        to="/s/$space/project/$project"
        params={{ space, project: project.id }}
        className={styles.item}
        activeProps={{ "aria-current": "page" }}
        activeOptions={IGNORE_TASK}
        data-empty={n === 0 || undefined}
        data-within={within || undefined}
        onPointerOver={tipIfCut}
        onFocus={tipIfCut}
        {...(n === undefined ? {} : { "aria-label": t("nav.counted", { view: name, count: n }) })}
        {...dock.props}
      >
        <span className={styles.label} data-label="" dir="auto">
          {name}
        </span>
        <Count n={n} />
        <GoHint id="go-projects" />
      </Link>
      {dock.menu}
    </>
  );
}

/**
 * An item of the side menu that can stand in the side panel (`dock`, where the page has one): a
 * click with the command key puts it there, and its menu (a right click, Shift+F10) offers Open and
 * Open in the side panel. Any other item keeps the browser's click and menu.
 */
function useDock(
  link: RefObject<HTMLAnchorElement | null>,
  label: string,
  open: () => void,
  dock: (() => void) | undefined,
): { readonly props: object; readonly menu: ReactNode } {
  const t = useT();
  const menu = useRowMenu(link);
  if (dock === undefined) return { props: {}, menu: null };
  return {
    props: {
      ...menu.rowProps,
      onClick: (event: MouseEvent) => {
        if (linkWay(event, true) !== "panel") return;
        event.preventDefault();
        dock();
      },
    },
    menu:
      menu.at === undefined ? null : (
        <ContextMenu
          at={menu.at}
          home={link}
          label={label}
          onClose={menu.close}
          entries={[
            { kind: "action", id: "open", text: t("menu.open"), part: "menu-open", run: open },
            { kind: "action", id: "panel", text: t("panel.dock"), part: "menu-panel", run: dock },
          ]}
        />
      ),
  };
}

/**
 * A fold button's branch opens or closes: what opens unfolds into the room the lines below make,
 * and what closes folds away as they close the gap.
 */
/**
 * A view in the side menu: a click goes to it. Those read beside the work (Activity, Agents and the
 * Library) can stand in the side panel. The task lists cannot: the main view is where a person works
 * through a list, one at a time, with its keys.
 */
function ViewItem({
  space,
  view,
  count,
  empty,
  moved,
}: {
  readonly space: string;
  readonly view: View;
  readonly count: number | undefined;
  readonly empty: boolean;
  readonly moved: number | undefined;
}) {
  const t = useT();
  const intl = useIntl();
  const router = useRouter();
  const panel = usePanel();
  const link = useRef<HTMLAnchorElement>(null);
  const label = t(VIEW_LABEL[view]);
  const dock = useDock(
    link,
    label,
    () => {
      void router.navigate({ to: "/s/$space/$view", params: { space, view } });
    },
    panel === undefined || !isPanelKey(view)
      ? undefined
      : () => {
          panel.open({ kind: view, ref: view, title: label }, false);
        },
  );
  return (
    <li>
      <Link
        ref={link}
        to="/s/$space/$view"
        params={{ space, view }}
        className={styles.item}
        activeProps={{ "aria-current": "page" }}
        activeOptions={IGNORE_TASK}
        data-view={view}
        data-empty={empty || undefined}
        {...(moved !== undefined
          ? { "aria-label": t("nav.trashMoved", { view: label, count: moved }) }
          : count === undefined
            ? {}
            : { "aria-label": t("nav.counted", { view: label, count }) })}
        {...dock.props}
      >
        <ViewIcon view={view} />
        <span className={styles.label}>{label}</span>
        {count === undefined || empty ? null : (
          <span className={styles.count} aria-hidden="true">
            {intl.formatNumber(count)}
          </span>
        )}
        {moved === undefined ? null : (
          <span className={styles.count} data-mark aria-hidden="true">
            {intl.formatNumber(moved)}
          </span>
        )}
        <GoHint id={goTo(view)} />
      </Link>
      {dock.menu}
    </li>
  );
}

function toggleIn(button: HTMLElement, toggle: () => void): void {
  const branch = button.closest("li") ?? button.parentElement;
  const closing = branch?.querySelector(":scope > ul");
  leave(closing, true);
  moveWith(button.closest("[data-tree]"), toggle);
  if (closing === null) arrive(branch?.querySelector(":scope > ul"), "row");
}

/**
 * More: the lists of tasks a person needs less often, under one line that opens and closes them in
 * place. Closed, it carries the Trash's mark, and the way back to a list of it on screen.
 */
function More({
  id,
  open,
  onToggle,
  within,
  moved,
  children,
}: {
  readonly id: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  /** The name of its list on screen, when one is. */
  readonly within: string | undefined;
  /** What agents moved to the Trash since the person last looked. */
  readonly moved: number | undefined;
  readonly children: ReactNode;
}) {
  const t = useT();
  const intl = useIntl();
  const mark = open ? undefined : moved;
  const holds = open ? undefined : within;
  return (
    <li className={styles.more} data-folded={!open || undefined}>
      <button
        type="button"
        className={styles.item}
        data-part="more"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-describedby={holds === undefined ? undefined : `${id}-holds`}
        data-within={holds === undefined ? undefined : true}
        {...(mark === undefined ? {} : { "aria-label": t("nav.moreMoved", { count: mark }) })}
        onClick={(event) => {
          toggleIn(event.currentTarget, onToggle);
        }}
      >
        <ChevronIcon />
        <span className={styles.label}>{t("nav.more")}</span>
        {holds === undefined ? null : (
          <span id={`${id}-holds`} hidden>
            {t("nav.moreHolds", { view: holds })}
          </span>
        )}
        {mark === undefined ? null : (
          <span className={styles.count} data-mark aria-hidden="true">
            {intl.formatNumber(mark)}
          </span>
        )}
      </button>
      {open ? (
        <ul className={styles.list} id={id}>
          {children}
        </ul>
      ) : null}
    </li>
  );
}

/** What every line of the tree reads. */
interface TreeProps {
  readonly space: string;
  /** Names the lists of this menu: the side menu and the drawer can both be in the page. */
  readonly menu: string;
  readonly counts: ReadonlyMap<string, number> | undefined;
  readonly folded: (node: string, depth: number) => boolean;
  readonly onToggle: (node: string) => void;
  /** The project on screen. */
  readonly shown: string | undefined;
}

/**
 * A project's line and, unless folded, the projects under it. `level` is its place in this list
 * (1 for a line of its own, as under Archived); its depth in the tree decides how it starts.
 */
function Branch({
  entry,
  level,
  label,
  tree,
}: {
  readonly entry: TreeEntry;
  readonly level: number;
  readonly label?: string;
  readonly tree: TreeProps;
}) {
  const t = useT();
  const { nodes } = useLive();
  const { node, children } = entry;
  const isFolded = children.length > 0 && tree.folded(node.id, entry.depth);
  const n = tree.counts === undefined ? undefined : (tree.counts.get(node.id) ?? 0);
  const list = `${tree.menu}-${node.id}`;
  const name = label ?? node.title;
  const within =
    isFolded &&
    tree.shown !== undefined &&
    tree.shown !== node.id &&
    isUnder(nodes, tree.shown, node.id);
  return (
    <li data-node={node.id} data-depth={level} data-folded={isFolded || undefined}>
      {/* A line of its own takes its project's colour: on its fold button, or its dot. */}
      <div
        className={level === 1 ? `${styles.area} slot-${String(entry.slot)}` : styles.area}
        data-key={node.id}
      >
        {children.length > 0 ? (
          <button
            type="button"
            className={styles.fold}
            data-part="fold"
            aria-expanded={!isFolded}
            aria-controls={isFolded ? undefined : list}
            aria-label={t(isFolded ? "nav.unfold" : "nav.fold", { area: name })}
            data-tip={t(isFolded ? "nav.unfold" : "nav.fold", { area: name })}
            onClick={(event) => {
              toggleIn(event.currentTarget, () => {
                tree.onToggle(node.id);
              });
            }}
          >
            <ChevronIcon />
          </button>
        ) : (
          <span className={styles.fold} aria-hidden="true">
            {level === 1 ? <span className={styles.dot} /> : null}
          </span>
        )}
        <ProjectLink space={tree.space} project={node} label={label} n={n} within={within} />
      </div>
      {isFolded || children.length === 0 ? null : (
        <ul className={styles.children} id={list}>
          {children.map((child) => (
            <Branch key={child.node.id} entry={child} level={level + 1} tree={tree} />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Archived: each archived project, named with the projects above it, with everything under it,
 * each with its count and a link to its page. Nothing here takes new work.
 */
function Shelf({
  id,
  entries,
  tree,
  open,
  onToggle,
}: {
  readonly id: string;
  readonly entries: readonly ShelvedEntry[];
  readonly tree: TreeProps;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const t = useT();
  const { nodes } = useLive();
  const shown = tree.shown;
  const within =
    shown !== undefined && entries.some((entry) => isUnder(nodes, shown, entry.node.id));
  return (
    <div className={styles.shelf} data-folded={!open || undefined}>
      <button
        type="button"
        className={styles.item}
        data-part="archived"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-within={(!open && within) || undefined}
        data-key="archived"
        onClick={(event) => {
          toggleIn(event.currentTarget, onToggle);
        }}
      >
        <ChevronIcon />
        <span className={styles.label}>{t("nav.archived")}</span>
      </button>
      {open ? (
        <ul className={styles.list} id={id}>
          {entries.map((entry) => (
            <Branch
              key={entry.node.id}
              entry={entry}
              level={1}
              label={[...entry.above, entry.node].reduce(
                (named, n) =>
                  named === "" ? n.title : t("fact.areaProject", { area: named, project: n.title }),
                "",
              )}
              tree={tree}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function Sidebar({
  space,
  shelfOpen,
  onShelf,
}: {
  readonly space: string;
  /**
   * Archived is open: the page's, not the sidebar's, so the narrow drawer keeps it when it closes
   * and opens again. It starts folded in every tab and after a reload: out of the way until asked.
   */
  readonly shelfOpen: boolean;
  readonly onShelf: (open: boolean) => void;
}) {
  const t = useT();
  const state = useLive();
  // The rows are known from the first snapshot on (an offline tab keeps them).
  const known = state.space !== undefined;
  const entries = useMemo(
    () => sidebarEntries(known ? viewCounts(state.tasks.values()) : undefined),
    [known, state.tasks],
  );
  const counts = useMemo(
    () => (known ? groupCounts(state.tasks.values(), state.nodes) : undefined),
    [known, state.tasks, state.nodes],
  );
  const groups = useMemo(() => sidebarTree(state.nodes), [state.nodes]);
  const { folded, toggle } = useFolds(space);
  // The side menu and the drawer can both be in the page: each names its own lists.
  const menu = useId();
  // New project: open.
  const [adding, setAdding] = useState(false);
  const here = useParams({ strict: false });
  const shown = "project" in here ? here.project : undefined;
  const view = "view" in here ? here.view : undefined;
  // The Trash counts only what agents moved there since the person last had it open.
  const moved = useMovedByOthers(view === "trash");
  const trashMark = moved > 0 ? moved : undefined;
  const [moreOpen, setMore] = useMore();
  // The list under More on screen, if one is.
  const inMore =
    view !== undefined && isView(view) && (MENU.more as readonly View[]).includes(view)
      ? view
      : undefined;
  const item = (key: View) => {
    const { count, empty }: SidebarEntry = entries.get(key) ?? { empty: false };
    return (
      <ViewItem
        key={key}
        space={space}
        view={key}
        count={count}
        empty={empty}
        moved={key === "trash" ? trashMark : undefined}
      />
    );
  };
  const tree: TreeProps = {
    space,
    menu,
    counts,
    folded,
    onToggle: toggle,
    shown,
  };

  return (
    <div className={styles.sidebar}>
      <SpaceSwitcher space={space} name={state.space?.name} named={showsNothing(state)} />
      <div className={styles.scroll} data-tree="" onKeyDown={toProject}>
        <ul className={styles.list}>
          {MENU.top.map(item)}
          <More
            id={`${menu}-more`}
            open={moreOpen}
            onToggle={() => {
              setMore(!moreOpen);
            }}
            within={inMore === undefined ? undefined : t(VIEW_LABEL[inMore])}
            moved={trashMark}
          >
            {MENU.more.map(item)}
          </More>
        </ul>
        <ul className={styles.list} data-group="pages">
          {MENU.pages.map(item)}
        </ul>
        {groups.live.length === 0 ? null : (
          <ul className={styles.list} data-group="projects">
            {groups.live.map((entry) => (
              <Branch key={entry.node.id} entry={entry} level={1} tree={tree} />
            ))}
          </ul>
        )}
        {groups.archived.length === 0 ? null : (
          <Shelf
            id={`${menu}-archived`}
            entries={groups.archived}
            tree={tree}
            open={shelfOpen}
            onToggle={() => {
              onShelf(!shelfOpen);
            }}
          />
        )}
      </div>
      <div className={styles.foot}>
        <UpdateOffer />
        <SettingsLink
          className={styles.gear}
          aria-label={t("nav.settings")}
          data-tip={t("nav.settings")}
        >
          <SettingsIcon />
        </SettingsLink>
        <Button
          className={styles.gear}
          aria-label={t("project.new")}
          data-tip={t("project.new")}
          onPress={() => {
            setAdding(true);
          }}
        >
          <PlusIcon />
        </Button>
      </div>
      {adding ? (
        // The foot's project goes at the top unless the person chooses a place.
        <NewProjectWindow
          space={space}
          parent={undefined}
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
    </div>
  );
}
