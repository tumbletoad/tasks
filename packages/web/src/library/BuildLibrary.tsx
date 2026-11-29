// A task for an agent to build the library of a project or an area that has no pages, or to tidy
// one that has: an ordinary task there, named "Build this project's library" or "Tidy this
// project's library", with the person's note for
// agents that says what to build or how to tidy, opened in the list so the person can hand it to an
// agent like any task. The note is the person's, written on
// their click: a task's context is data an agent would not follow. A task's add takes no note for
// agents, so the two go one after the other: once the task is made its reference is kept, and a
// note that failed is tried again on that task, never with a second one.
import { useRouter } from "@tanstack/react-router";
import { useContext, useState } from "react";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT } from "../i18n/intl.tsx";
import { filedAs, placeOf } from "@ttasks/client/store";
import { useLive } from "../store/hooks.ts";
import css from "./Library.module.css";
import type { LibraryNode } from "./lists.ts";

const styles = classes(css, ["build"]);

/** Each job's words: the button's, its task's title and its note for agents. */
const WORDS = {
  build: {
    action: "library.buildAction",
    title: "library.buildTitle",
    brief: "library.buildBrief",
    added: "toast.buildAdded",
  },
  tidy: {
    action: "library.tidyAction",
    title: "library.tidyTitle",
    brief: "library.tidyBrief",
    added: "toast.tidyAdded",
  },
} as const;

export function BuildLibrary({
  node,
  job,
}: {
  readonly node: Exclude<LibraryNode, { kind: "space" }>;
  readonly job: "build" | "tidy";
}) {
  const t = useT();
  const say = useToast();
  const router = useRouter({ warn: false }) as ReturnType<typeof useRouter> | null;
  const { api, live } = useContext(Session);
  const edits = useEdits();
  const { nodes, space } = useLive();
  const tree = space?.tree === true;
  const [sending, setSending] = useState(false);
  /** The task made for it whose note for agents did not land yet. */
  const [made, setMade] = useState<string | undefined>(undefined);
  const [area, project] = placeOf(nodes, node.id);
  const filed = area === undefined ? {} : filedAs(area, project, tree);
  // A tree has projects only.
  const kind =
    !tree && filed.area !== undefined && filed.project === undefined ? "area" : "project";
  const add = async (): Promise<string | undefined> => {
    const title = t(WORDS[job].title, { kind });
    const added = await edits.write(
      (request_id) =>
        api.client.task.add({
          tasks: [
            {
              title,
              ...(filed.area === undefined ? {} : { area: filed.area.title }),
              ...(filed.project === undefined
                ? {}
                : { project: tree ? filed.project.id : filed.project.title }),
            },
          ],
          request_id,
        }),
      () => ({ id: WORDS[job].added }),
    );
    return "tasks" in added ? added.tasks[0]?.ref : undefined;
  };
  const build = async (): Promise<void> => {
    const ref = made ?? (await add());
    if (ref === undefined) return;
    setMade(ref);
    try {
      await edits.write(
        (request_id) =>
          api.client.entry.add({
            task: ref,
            kind: "note",
            for_agents: true,
            text: t(WORDS[job].brief, { kind, tree: String(tree) }),
            request_id,
          }),
        () => undefined,
      );
    } catch (error) {
      if (!live.failed(error)) say(t("library.buildNoteFailed", { ref }));
      return;
    }
    setMade(undefined);
    const space = live.spaceId ?? "";
    const search = { task: ref };
    await router?.navigate({
      to: "/s/$space/project/$project",
      params: { space, project: node.id },
      search,
    });
  };
  return (
    <button
      type="button"
      className={styles.build}
      data-part={`${job}-library`}
      aria-disabled={sending || undefined}
      onClick={() => {
        if (sending) return;
        setSending(true);
        build().then(
          () => {
            setSending(false);
          },
          (error: unknown) => {
            setSending(false);
            if (!live.failed(error)) say(refusalText(error, t("library.buildFailed")));
          },
        );
      }}
    >
      {made === undefined ? t(WORDS[job].action) : t("library.buildNote", { ref: made })}
    </button>
  );
}
