// Shows a task's or a project's folder in the file manager of the computer the service runs on: the
// page is served there only, and the toast names that computer for a page looked at through a
// forwarded port.
import { useCallback, useContext } from "react";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { folderRefusal } from "../row/launch.ts";

/** Shows the folder of the task or the project whose ID it is given. */
export function useShowFolder(): (owner: string) => void {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  return useCallback(
    (owner: string) => {
      api.showFolder(owner).then(
        ({ opened, machine }) => {
          say(t("row.folderShown", { machine: machine ?? "", opened: opened ? "yes" : "no" }));
        },
        (error: unknown) => {
          if (live.failed(error)) return;
          say(t("row.folderNotShown", { reason: folderRefusal(error)?.reason ?? "other" }));
        },
      );
    },
    [api, live, say, t],
  );
}
