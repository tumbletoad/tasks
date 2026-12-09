// A link to a project's window (ProjectWindow.tsx) from where a project is named without being the
// way to it. Apart from the window, so a task's window can name a project without importing the screen.
import { useRouterState } from "@tanstack/react-router";
import type { NodeRow } from "@ttasks/client/store";
import type { MouseEvent, ReactNode } from "react";
import { noteFollowed } from "../library/parts.tsx";
import { useAddressWindow, withWindow } from "../window/address.ts";

export const useProjectWindow = () => useAddressWindow("project");

/** A project named where it is not the way to it: its window over the page on screen. */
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
  return (
    <a
      href={href}
      className={className}
      data-part="project-open"
      data-ref={node.id}
      dir="auto"
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        noteFollowed(event.currentTarget);
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        windows.open(node.id);
      }}
    >
      {children ?? node.title}
    </a>
  );
}
