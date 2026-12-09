// A link to a project's window (ProjectWindow.tsx) from where a project is named without being the
// way to it. Apart from the window, so a task's window can name a project without importing the screen.
import type { NodeRow } from "@ttasks/client/store";
import type { ReactNode } from "react";
import { useAddressWindow } from "../window/address.ts";
import { WindowLink } from "../window/WindowLink.tsx";

export const useProjectWindow = () => useAddressWindow("project");

/** A project named where it is not the way to it, with its title unless told otherwise. */
export function ProjectLink({
  node,
  className,
  children,
}: {
  readonly node: Pick<NodeRow, "id" | "title">;
  readonly className?: string | undefined;
  readonly children?: ReactNode;
}) {
  return (
    <WindowLink of="project" value={node.id} className={className} part="project-open">
      {children ?? node.title}
    </WindowLink>
  );
}
