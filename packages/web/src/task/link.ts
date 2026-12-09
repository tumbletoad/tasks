// A task's link, copied: the window's menu and a row's menu offer it.
import { useCallback, useContext } from "react";
import type { TaskRow } from "@ttasks/client/store";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";

/** Copies the task's address on this page, and says whether it was copied. */
export function useCopyLink(): (task: Pick<TaskRow, "ref">) => void {
  const t = useT();
  const say = useToast();
  const { live } = useContext(Session);
  return useCallback(
    (task) => {
      const link = `${window.location.origin}/s/${live.spaceId ?? ""}/task/${task.ref}`;
      navigator.clipboard.writeText(link).then(
        () => {
          say(t("window.linkCopied"));
        },
        () => {
          say(t("row.copyFailed"));
        },
      );
    },
    [live, say, t],
  );
}
