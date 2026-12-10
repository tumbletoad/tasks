// A link to a routine's or a project's window over the page on screen; with the command key held,
// or inside the side panel, a tab there.
import { useRouterState } from "@tanstack/react-router";
import type { MouseEvent, ReactNode } from "react";
import { noteFollowed } from "../library/parts.tsx";
import { linkWay, usePanel } from "../panel/context.ts";
import { useAddressWindow, withWindow } from "./address.ts";

export function WindowLink({
  of,
  value,
  className,
  part,
  tip,
  description,
  children,
}: {
  readonly of: "routine" | "project";
  readonly value: string;
  readonly className?: string | undefined;
  readonly part?: string | undefined;
  readonly tip?: string | undefined;
  /** What a screen reader says after the link's name, when its tip says more. */
  readonly description?: string | undefined;
  readonly children: ReactNode;
}) {
  const href = useRouterState({ select: (s) => withWindow(s.location.href, of, value) });
  const windows = useAddressWindow(of);
  const panel = usePanel();
  return (
    <a
      href={href}
      className={className}
      data-part={part}
      data-ref={value}
      data-tip={tip}
      aria-description={description}
      dir="auto"
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        noteFollowed(event.currentTarget);
        const way = linkWay(event, panel !== undefined);
        if (way === "browser") return;
        event.preventDefault();
        windows.open(value, way === "panel" ? "panel" : undefined);
      }}
    >
      {children}
    </a>
  );
}
