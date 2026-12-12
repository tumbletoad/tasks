// Back up now: the backup `ttasks space backup` makes, through the service, of a space that is
// open. One at a time per place that offers it; a refusal says why in the service's words, or for
// a full disk or a failed write in the words the daily backup's trouble uses.
import { useState } from "react";
import { Refused } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { useFailure } from "./failure.ts";
import { useMachineApi } from "./session.tsx";

/** The storage failures the service names only by code: what the page says of them itself. */
const OWN_WORDS: Readonly<Record<string, "disk_full" | "failed">> = {
  BUNDLE_LIMIT_EXCEEDED: "disk_full",
  BACKUP_FAILED: "failed",
  STORAGE_WORKER_FAILED: "failed",
};

export interface BackUpNow {
  readonly working: boolean;
  /** Why the last press made no backup, until the next press. */
  readonly notMade: string | undefined;
  readonly start: () => void;
}

/** Backs up `space` on `start`, then waits for `onMade` (the place reading its list again). */
export function useBackUpNow(space: string, onMade: () => Promise<void> | void): BackUpNow {
  const t = useT();
  const api = useMachineApi();
  const failure = useFailure();
  const [working, setWorking] = useState(false);
  const [notMade, setNotMade] = useState<string>();
  const start = () => {
    if (working) return;
    setWorking(true);
    setNotMade(undefined);
    api
      .backupSpace(space)
      .then(onMade, (error: unknown) => {
        const cause = error instanceof Refused ? error.data["cause"] : undefined;
        const own = typeof cause === "string" ? OWN_WORDS[cause] : undefined;
        setNotMade(
          own !== undefined || (error instanceof Refused && error.code === "internal")
            ? t("backups.notMade", { why: own ?? "failed" })
            : failure(error, t("backups.notMade", { why: "failed" })),
        );
      })
      .finally(() => {
        setWorking(false);
      });
  };
  return { working, notMade, start };
}
