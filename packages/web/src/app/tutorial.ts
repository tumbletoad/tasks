// Start the tutorial: the service opens its space, or makes it the first time, and the tab goes to
// its Open view, where every step stands in order under its chapter.
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useT } from "../i18n/intl.tsx";
import { useFailure } from "./failure.ts";
import { openedFor } from "./opened.ts";
import { useMachineApi } from "./session.tsx";

/** `say`: where a failure is told when the press came from a menu that closed (a toast). */
export function useTutorial(say?: (words: string) => void): {
  readonly start: () => void;
  readonly busy: boolean;
  /** Why the last press opened nothing, in the page's words. */
  readonly failed: string | undefined;
} {
  const t = useT();
  const failure = useFailure();
  const api = useMachineApi();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const start = () => {
    if (busy) return;
    setBusy(true);
    setFailed(undefined);
    api.tutorial().then(
      (made) => {
        openedFor(made.id, made.copy);
        void navigate({ to: "/s/$space/$view", params: { space: made.id, view: "open" } });
      },
      (error: unknown) => {
        setBusy(false);
        const words = failure(error, t("tutorial.failed"));
        if (say !== undefined && words !== undefined) say(words);
        else setFailed(words);
      },
    );
  };
  return { start, busy, failed };
}
