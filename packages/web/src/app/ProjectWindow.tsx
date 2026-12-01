// A project's window: the project itself, for a glance or a change from where it is mentioned (the
// path in a task's or a routine's window, a list's heading in the views, Needs you, search), without
// leaving the page. Its name corrected in place, its brief, how it stands, where it sits with Move
// to…, its folder, Archive or Unarchive, and a run's question that waits with its answer's field
// (Needs you sends the person here for it), each the project screen's own piece. "Open the project"
// goes to its screen, where its tasks, library, notes, Open and Run are. The tree navigates: the
// side menu and a project's screen, its subprojects' headings too, go to the screen.
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { trail, type NodeRow } from "@ttasks/client/store";
import { ProjectFolder } from "../folder/ProjectFolder.tsx";
import { useT } from "../i18n/intl.tsx";
import { useLive } from "../store/hooks.ts";
import { Fact } from "../task/Facts.tsx";
import { pathText } from "../task/PlacePath.tsx";
import taskCss from "../task/Task.module.css";

import { WindowFrame, WindowOverlay } from "../window/Window.tsx";
import { ArchivedLine } from "./Archived.tsx";
import { NodeRuns } from "./NodeRun.tsx";
import { classes } from "./css.ts";
import { Archive, Brief, MoveTo, Named, StatusLine, useStatus } from "./ProjectScreen.tsx";
import { useProjectWindow } from "./project-link.tsx";

const task = classes(taskCss, ["facts", "strip", "button"]);

/**
 * The project's window from its address. An address naming a project the space does not have (an
 * old link, or one that left the space while it showed) closes once the space is read, so it never
 * stands in the way of another window.
 */
export function ProjectAt({ id }: { readonly id: string }) {
  const state = useLive();
  const found = state.nodes.get(id);
  const node = found?.kind === "project" ? found : undefined;
  const windows = useProjectWindow();
  const gone = state.space !== undefined && node === undefined;
  useEffect(() => {
    if (gone) windows.close();
  }, [gone, windows]);
  return node === undefined ? null : <ProjectWindow key={node.id} node={node} />;
}

function ProjectWindow({ node }: { readonly node: NodeRow }) {
  const t = useT();
  const state = useLive();
  const windows = useProjectWindow();
  const { status } = useStatus(node.id);
  const path = trail(state.nodes, node.id);
  const above = path.slice(0, -1).map((n) => n.title);
  // An archived project, or one inside an archived one, is not reshaped until it is back.
  const active = path.every((n) => n.state !== "archived");
  const holds = active && state.space !== undefined && state.space.read_only === undefined;
  const where = above.length === 0 ? t("place.top") : pathText(above, 0, t);
  return (
    <WindowOverlay label={node.title} id={node.id} name={node.id} onClose={windows.close} fit>
      <WindowFrame
        id={node.id}
        path={<span dir="auto">{where}</span>}
        onClose={windows.close}
        heading={
          <Named
            node={node}
            renames={holds}
            view={(name, pen) => (
              <>
                <span dir="auto">{name}</span>
                {pen}
              </>
            )}
          />
        }
        title={<Brief node={node} />}
        main={
          <>
            <ArchivedLine project={node.id} />
            <StatusLine status={status} />
            {holds ? <NodeRuns on={node.id} question /> : null}
          </>
        }
        side={
          <dl className={task.facts} aria-label={t("fact.label")} data-editable="">
            {/* Where it sits is the header's path: here only the way to move it. */}
            {holds ? (
              <Fact label={t("project.place")}>
                <MoveTo node={node} />
              </Fact>
            ) : null}
            <Fact label={t("folder.label")}>
              <ProjectFolder project={node.id} wraps />
            </Fact>
            {active ? (
              <Fact label={t("fact.status")}>
                <Archive node={node} />
              </Fact>
            ) : null}
          </dl>
        }
        foot={
          <div className={task.strip}>
            <Link
              to="/s/$space/project/$project"
              params={{ space: state.space?.id ?? "", project: node.id }}
              className={task.button}
              data-default=""
              data-part="project-screen"
            >
              {t("project.openScreen")}
            </Link>
          </div>
        }
      />
    </WindowOverlay>
  );
}
