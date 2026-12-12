// Back up now: the backup `ttasks space backup` makes, through the service, of a space that is
// open. One at a time per place that offers it. It says what the command says: the files the backup
// leaves out, or why no backup passed its trial restore, in the service's words.
import { useState } from "react";
import { useT } from "../i18n/intl.tsx";
import { useFailure } from "./failure.ts";
import { useMachineApi } from "./session.tsx";

export interface BackUpNow {
  readonly working: boolean;
  /** What the last press found to say, until the next press. */
  readonly said: string | undefined;
  readonly start: () => void;
}

/**
 * Backs up `space` on `start`, then calls `after` (the place reading its list again), made or not:
 * a backup that failed its trial restore is kept. `after` gets the words for the files the backup
 * leaves out, if any.
 */
export function useBackUpNow(
  space: string,
  after: (lost: string | undefined) => Promise<void> | void,
): BackUpNow {
  const t = useT();
  const api = useMachineApi();
  const failure = useFailure();
  const [working, setWorking] = useState(false);
  const [said, setSaid] = useState<string>();
  const start = () => {
    if (working) return;
    setWorking(true);
    setSaid(undefined);
    api
      .backupSpace(space)
      .then(
        (missing) => {
          const lost =
            missing.length === 0
              ? undefined
              : t("backups.leavesOut", { count: missing.length, names: missing.join(", ") });
          setSaid(lost);
          return after(lost);
        },
        (error: unknown) => {
          setSaid(failure(error, t("backups.notMade")));
          return after(undefined);
        },
      )
      .finally(() => {
        setWorking(false);
      });
  };
  return { working, said, start };
}
