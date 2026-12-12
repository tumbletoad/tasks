// What the frame gives the components inside it: the toast, and the tab's title.
import { createContext, useContext, useEffect } from "react";
import { useT } from "../i18n/intl.tsx";
import type { Msg } from "../row/model.ts";
import { useLive } from "../store/hooks.ts";

/** What a toast's one action does, and its label. */
export interface ToastAction {
  readonly label: Msg;
  readonly run: () => void;
}

/** How a message of the page's own stands, beside its words and action. */
export interface SayHow {
  /** Its action is a way back, not an answer to an error: the plain look, kept until closed. */
  readonly plain?: true;
  /** It belongs to an add that opens what it made: it outlives that one change of view. */
  readonly outlivesView?: true;
  /** It goes when this aborts: its action could no longer do what it says. */
  readonly until?: AbortSignal;
}

/**
 * A short, polite message at the foot of the page. One with an action asks something, so it stays
 * until it is answered or dismissed.
 */
export const ToastContext = createContext<
  (text: string, action?: ToastAction, how?: SayHow) => void
>(() => undefined);
export const useToast = () => useContext(ToastContext);

/** Names the view in the tab's title: "<view> · <space>"; none names nothing. */
export function useTitle(view: string | undefined): void {
  const t = useT();
  const name = useLive().space?.name;
  useEffect(() => {
    if (name !== undefined && view !== undefined) {
      document.title = t("app.title", { view, space: name });
    }
  }, [t, view, name]);
}
