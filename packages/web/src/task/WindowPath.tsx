// Where a window's thing is, in its header: each project from the top, a link to that project's
// window, then what ends the path. That end is the thing itself (a task's or a routine's reference,
// a project's name) or, for a thing still being written, the place it goes; where the thing can be
// moved, the end is the button that moves it. Short of room the levels give way, the first first,
// and the end shows whole.
import { useRouter } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { archivedGroup } from "@ttasks/client/today";
import type { NodeRow } from "@ttasks/client/store";
import { ProjectLink } from "../app/project-link.tsx";
import { classes } from "../app/css.ts";
import { ChevronIcon } from "../app/Icons.tsx";
import { useT } from "../i18n/intl.tsx";
import css from "./Chips.module.css";

const chip = classes(css, ["ref", "levels", "quiet"]);

/** The end's button that moves the thing: its look and its words, with the arrow after them. */
export function moverOf(
  label: string,
  text: ReactNode,
): { readonly className: string; readonly label: string; readonly children: ReactNode } {
  return {
    className: chip.ref,
    label,
    children: (
      <>
        <span dir="auto">{text}</span>
        <ChevronIcon />
      </>
    ),
  };
}

/** The end as plain words: a thing that is not moved from here. */
export function PathEnd({ children }: { readonly children: ReactNode }) {
  return (
    <span className={chip.ref} data-part="window-ref" dir="auto">
      {children}
    </span>
  );
}

export function WindowPath({
  nodes,
  after,
  end,
}: {
  /** The projects from the top down to where the thing is. */
  readonly nodes: readonly NodeRow[];
  /** After the projects: the task a step belongs to. */
  readonly after?: ReactNode;
  readonly end: ReactNode;
}) {
  const t = useT();
  // A window drawn without the page's router (a component's own test) reads its path as text.
  const routed = (useRouter({ warn: false }) as unknown) !== null;
  // A thing stays in its project when that is archived: the path says so after its name.
  const shelved = archivedGroup(nodes[0], nodes.length > 1 ? nodes.at(-1) : undefined)?.row.id;
  const parts: ReactNode[] = nodes.map((node) => (
    <Fragment key={node.id}>
      {!routed ? <span dir="auto">{node.title}</span> : <ProjectLink node={node} />}
      {node.id === shelved ? (
        <span className={chip.quiet} data-part="archived">
          {t("area.archived")}
        </span>
      ) : null}
    </Fragment>
  ));
  if (after !== undefined) parts.push(after);
  // The end keeps its place whether levels stand before it or not: a move into or out of a project
  // keeps the button that moved it, and the focus on it.
  const levels = parts.length > 0;
  return (
    <>
      {levels ? <span className={chip.levels}>{parts}</span> : null}
      {levels ? <span data-sep="" aria-hidden="true" /> : null}
      {end}
    </>
  );
}
