// A project's window: the project itself, for a glance or a change from where it is mentioned (the
// path in a task's or a routine's window, a list's heading in the views, Needs you, search), without
// leaving the page, in a task's shape. Its name corrected in place and its brief; where it sits ends
// the header's path, whose end moves it; its folder as a chip, with the file manager's tool in the
// header; Archive in the header's menu and, once archived, Unarchive beside the chip that says so;
// how it stands, and a run's question that waits with its answer's field (Needs you sends the person
// here for it). "Open the project" goes to its screen, where its tasks, library, notes, Open and Run
// are. The tree navigates: the side menu and a project's screen, its subprojects' headings too, go
// to the screen.
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";
import { trail, type NodeRow } from "@ttasks/client/store";
import { ProjectFolderChip } from "../folder/ProjectFolder.tsx";
import { useShowFolder } from "../folder/show.ts";
import { useT } from "../i18n/intl.tsx";
import { FolderOpenIcon, StatusIcon } from "../row/icons.tsx";
import { useLive } from "../store/hooks.ts";
import { Chips, chipClass, Still } from "../task/Chip.tsx";
import chipCss from "../task/Chips.module.css";
import taskCss from "../task/Task.module.css";
import { moverOf, PathEnd, WindowPath } from "../task/WindowPath.tsx";
import { surfaceMotion } from "../theme/motion.ts";
import { linkWay, usePanel } from "../panel/context.ts";
import { toolClass, WindowFrame, WindowOverlay, type FrameMove } from "../window/Window.tsx";
import { shelvedOf, useArchive, useUnarchive } from "./Archived.tsx";
import { MoreIcon } from "./Icons.tsx";
import { NodeRuns } from "./NodeRun.tsx";
import { classes } from "./css.ts";
import { Brief, MoveTo, Named, StatusLine, useStatus } from "./ProjectScreen.tsx";
import { useProjectWindow } from "./project-link.tsx";

const task = classes(taskCss, ["strip", "button", "menu", "menuItem"]);
const chip = classes(chipCss, ["facts"]);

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
  const windows = useProjectWindow();
  const panel = usePanel();
  return (
    <WindowOverlay label={node.title} id={node.id} name={node.id} onClose={windows.close} fit>
      <ProjectCard
        node={node}
        onClose={windows.close}
        move={
          panel === undefined
            ? undefined
            : {
                to: "panel",
                go: () => {
                  panel.open({ kind: "project", ref: node.id, title: node.title }, true);
                  windows.close();
                },
              }
        }
      />
    </WindowOverlay>
  );
}

/** The project in the window's frame, in a window or in the side panel. */
export function ProjectCard({
  node,
  onClose,
  move,
}: {
  readonly node: NodeRow;
  /** None in the side panel, whose tabs close what they show. */
  readonly onClose?: (() => void) | undefined;
  readonly move?: FrameMove | undefined;
}) {
  const t = useT();
  const state = useLive();
  const panel = usePanel();
  const showFolder = useShowFolder();
  const unarchive = useUnarchive();
  const { status } = useStatus(node.id);
  const [folderHere, setFolderHere] = useState(false);
  const path = trail(state.nodes, node.id);
  // An archived project, or one inside an archived one, is not reshaped until it is back.
  const archived = shelvedOf(state.nodes, node.id);
  const holds =
    archived === undefined && state.space !== undefined && state.space.read_only === undefined;
  return (
    <WindowFrame
      id={node.id}
      path={
        <WindowPath
          nodes={path.slice(0, -1)}
          end={
            holds ? (
              <MoveTo
                node={node}
                look={moverOf(t("project.move", { project: node.title }), node.title)}
              />
            ) : (
              <PathEnd>{node.title}</PathEnd>
            )
          }
        />
      }
      menu={
        <>
          {folderHere ? (
            <button
              type="button"
              className={toolClass}
              data-part="show-folder"
              aria-label={t("place.show")}
              data-tip={t("place.show")}
              onClick={() => {
                showFolder(node.id);
              }}
            >
              <FolderOpenIcon />
            </button>
          ) : null}
          {archived === undefined ? <ProjectMenu node={node} /> : null}
        </>
      }
      onClose={onClose}
      move={move}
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
      title={
        <>
          <Brief node={node} />
          <div className={chip.facts}>
            <Chips>
              {archived === undefined ? null : (
                <>
                  <Still
                    part="archived"
                    label={t("fact.status")}
                    icon={<StatusIcon />}
                    tip={
                      archived.byArea
                        ? t("archived.inProject", { area: archived.shelved.title })
                        : t("archived.line")
                    }
                  >
                    {archived.byArea
                      ? t("archived.with", { area: archived.shelved.title })
                      : t("archived.state")}
                  </Still>
                  <button
                    type="button"
                    className={chipClass.back}
                    data-part="unarchive"
                    onClick={() => {
                      void unarchive(archived.shelved);
                    }}
                  >
                    {archived.byArea
                      ? t("archived.unarchiveArea", { area: archived.shelved.title })
                      : t("archived.unarchive")}
                  </button>
                </>
              )}
              <ProjectFolderChip project={node.id} onHere={setFolderHere} />
            </Chips>
          </div>
        </>
      }
      main={
        <>
          <StatusLine status={status} />
          {holds ? <NodeRuns on={node.id} question /> : null}
        </>
      }
      foot={
        <div className={task.strip}>
          <Link
            to="/s/$space/project/$project"
            params={{ space: state.space?.id ?? "", project: node.id }}
            className={task.button}
            data-default=""
            data-part="project-screen"
            onClick={(event) => {
              // The list it opens shows, also when it is the main view's already.
              if (linkWay(event, false) === "own") panel?.leave();
            }}
          >
            {t("project.openScreen")}
          </Link>
        </div>
      }
    />
  );
}

/** The rare action, in the header's menu as a task's are: Archive. */
function ProjectMenu({ node }: { readonly node: NodeRow }) {
  const t = useT();
  const archive = useArchive();
  const label = t("window.menu");
  return (
    <MenuTrigger>
      <Button className={toolClass} data-part="window-menu" aria-label={label}>
        <MoreIcon />
      </Button>
      <Popover ref={surfaceMotion} className={task.menu} placement="bottom end" offset={4}>
        <Menu
          aria-label={label}
          onAction={() => {
            void archive(node);
          }}
        >
          <MenuItem id="archive" className={task.menuItem} data-part="archive-project">
            {t("archived.archive")}
          </MenuItem>
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}
