// A link to a project's window (ProjectWindow.tsx) from where a project is named without being the
// way to it. Apart from the window, so a task's window can name a project without importing the screen.
import { useRouterState } from "@tanstack/react-router";
import type { NodeRow } from "@ttasks/client/store";
import type { MouseEvent, ReactNode } from "react";
import { noteFollowed } from "../library/parts.tsx";
import { linkWay, usePanel } from "../panel/context.ts";
import { useAddressWindow, withWindow } from "../window/address.ts";

export const useProjectWindow = () => useAddressWindow("project");

/**
 * A project named where it is not the way to it: its window over the page on screen; with the
 * command key held, or inside the side panel, a tab there.
 */
export function ProjectLink({
  node,
  className,
  children,
}: {
  readonly node: Pick<NodeRow, "id" | "title">;
  readonly className?: string | undefined;
  readonly children?: ReactNode;
}) {
  const href = useRouterState({ select: (s) => withWindow(s.location.href, "project", node.id) });
  const windows = useProjectWindow();
  const panel = usePanel();
  return (
    <a
      href={href}
      className={className}
      data-part="project-open"
      data-ref={node.id}
      dir="auto"
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        noteFollowed(event.currentTarget);
        const way = linkWay(event, panel !== undefined);
        if (way === "browser") return;
        event.preventDefault();
        windows.open(node.id, way === "panel" ? "panel" : undefined);
      }}
    >
      {children ?? node.title}
    </a>
  );
}
