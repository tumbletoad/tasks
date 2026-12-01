// What the page tells the person about an Open or a Copy once the service answered, the same for a
// task, a project and the space: the brief on the clipboard for an app that takes it by paste, what
// this way of opening could not carry, T3 Code's refusals with Start or Pair, and why an Open was
// refused. What a task's row also shows (its receipts, its folder line) stays with the list.
import { useCallback, useContext, useMemo } from "react";
import type { Instance } from "@ttasks/contracts/runs";
import type { Opened } from "../api.ts";
import { useToast, type ToastAction } from "../app/frame.ts";
import { useSettings } from "../app/settings-address.tsx";
import { Session } from "../context.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { useList, useT } from "../i18n/intl.tsx";
import {
  continueRefusal,
  folderRefusal,
  homeRefusal,
  instanceRefusal,
  markerWords,
  MARKER_REASONS,
  t3Refusal,
  type FolderRefusal,
} from "./launch.ts";
import { sayMsg } from "./say.ts";

/** What the page says of an Open its instance cannot do here (instanceRefusal). */
const REFUSED_WORDS = {
  not_for_space: "row.openNotForSpace",
  no_terminal: "row.openNoTerminal",
  own_home: "row.openOwnHome",
} as const;

/**
 * The service answered with a refusal (the page's `Refused`, or the generated client's error, both
 * with a code): nothing was done. A lost reply, or the service's own failure, may follow a change.
 */
export function refusedBy(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as Error & { code?: unknown }).code;
  return typeof code === "string" && code !== "internal";
}

export interface OpenAnswer {
  /**
   * Puts a brief on the clipboard, in the person's click. True once it is there. `then` is said
   * after the copy's outcome, in the same toast when the copy failed, so neither hides it.
   */
  readonly toClipboard: (text: string, pack?: boolean, then?: string) => Promise<boolean>;
  /** A launch's thread brought up in T3 Code. */
  readonly openInT3: (launch: string) => void;
  /**
   * Says what an Open the service answered means for the person, and puts its brief on the
   * clipboard when the app takes it by paste. False when that copy failed: the app opened
   * without it.
   */
  readonly opened: (opened: Opened, instance: Instance) => Promise<boolean>;
  /**
   * Says why the service refused an Open in `instance`, unless the refusal is about the folder:
   * that one it returns, for the caller to offer what fits.
   */
  readonly refused: (error: unknown, instance: Instance) => FolderRefusal | undefined;
  /**
   * Says what a folder refusal found: a marker's question with Open anyway (`anyway`), and
   * `choose` where another folder can be chosen.
   */
  readonly folderSaid: (found: FolderRefusal, anyway: () => void, choose?: ToastAction) => void;
  /** Says why Copy made no brief. */
  readonly copyRefused: (error: unknown) => void;
}

const nobody = (): void => undefined;

/**
 * The answers' words. `refusedIn` learns why an instance refused its last Open here, or that it
 * opened (undefined): a task's menu says it.
 */
export function useOpenAnswer(
  refusedIn: (instance: string, why: string | undefined) => void = nobody,
): OpenAnswer {
  const t = useT();
  const say = useToast();
  const settings = useSettings();
  const list = useList();
  const { api, live } = useContext(Session);

  const toClipboard = useCallback(
    (text: string, pack = false, then?: string): Promise<boolean> =>
      navigator.clipboard.writeText(text).then(
        () => {
          say(t(pack ? "row.packCopied" : "row.promptCopied"));
          if (then !== undefined) say(then);
          return true;
        },
        () => {
          say(then === undefined ? t("row.copyFailed") : `${t("row.copyFailed")} ${then}`);
          return false;
        },
      ),
    [say, t],
  );

  return useMemo(() => {
    const openInT3 = (launch: string): void => {
      api.t3("open", launch).then(
        ({ opened }) => {
          if (opened !== true) say(t("row.t3NotUp"));
        },
        (error: unknown) => {
          if (!live.failed(error)) say(t("row.t3NotUp"));
        },
      );
    };
    // What T3 Code's refusal offers: Start when it does not run (Pair needs its server), Pair when
    // TTasks is not paired, or the pairing ended or allows too little.
    const t3Next = (why: string, instance: string): ToastAction | undefined => {
      const act =
        why === "not_running"
          ? "start"
          : why === "not_paired" || why === "reconnect" || why === "pairing_denied"
            ? "pair"
            : undefined;
      if (act === undefined) return undefined;
      const answer = act === "start" ? "row.t3Starting" : "row.t3Pairing";
      return {
        label: { id: act === "start" ? "row.t3Start" : "row.t3Pair" },
        run: () => {
          refusedIn(instance, undefined);
          api.t3(act).then(
            ({ opened }) => {
              say(t(answer, { opened: opened === true ? "yes" : String(opened) }));
            },
            (error: unknown) => {
              if (!live.failed(error)) say(t(answer, { opened: "no" }));
            },
          );
        },
      };
    };

    const opened = async (answer: Opened, instance: Instance): Promise<boolean> => {
      const { receipt, copy } = answer;
      refusedIn(instance.key, receipt.state === "failed" ? (receipt.reason ?? "") : undefined);
      // What this way of opening could not carry is said before the person sends anything. A
      // second click while the first was opening got that launch: its words are a note.
      const said = [
        ...(answer.briefSent === true ? [t("row.briefSent", { label: instance.label })] : []),
        ...(answer.leftOut.length > 0
          ? [
              t("row.openedWithout", {
                label: instance.label,
                what: list(answer.leftOut.map((code) => t("row.leftOut", { what: code }))),
              }),
            ]
          : []),
        ...(answer.text === "note" ? [t("row.openedEarlier", { label: instance.label })] : []),
      ];
      const then = said.length === 0 ? undefined : said.join(" ");
      // T3 Code refused before making a thread: why, and what to do.
      if (
        receipt.state === "failed" &&
        (receipt.reason === "model_unavailable" ||
          receipt.reason === "no_default_model" ||
          receipt.reason === "pairing_denied")
      ) {
        say(
          t("row.openT3", { why: receipt.reason, label: instance.label }),
          t3Next(receipt.reason, instance.key),
        );
      }
      // T3 Code made the thread and did not come forward: the same thread, brought up.
      if (answer.linkOpened === false) {
        say(t("row.t3NotUp"), {
          label: { id: "row.openInT3" },
          run: () => {
            openInT3(receipt.id);
          },
        });
      }
      // The app takes the brief by paste: it opens without it when the copy failed.
      if (copy !== undefined) return toClipboard(copy, false, then);
      if (then !== undefined) say(then);
      return true;
    };

    const refused = (error: unknown, instance: Instance): FolderRefusal | undefined => {
      // A space that takes no change: why, and no Try again, which could not work.
      const readOnly = readOnlyReason(error);
      if (readOnly !== undefined) {
        say(t("row.openReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) }));
        return undefined;
      }
      // Its agent could not use the tools in this space: Settings is where that changes.
      const home = homeRefusal(error);
      if (home !== undefined) {
        say(
          t("row.openOtherSpace", {
            label: instance.label,
            space: home.works ?? t("apps.otherSpace"),
          }),
          {
            label: { id: "apps.title" },
            run: () => {
              settings.open("apps");
            },
          },
        );
        return undefined;
      }
      // T3 Code cannot open it now: why, and Start or Pair where they help.
      const t3Why = t3Refusal(error);
      if (t3Why !== undefined) {
        refusedIn(instance.key, t3Why);
        say(t("row.openT3", { why: t3Why, label: instance.label }), t3Next(t3Why, instance.key));
        return undefined;
      }
      // A Continue that could not open says why: nothing was stopped unless it says so.
      const notContinued = continueRefusal(error);
      if (notContinued !== undefined) {
        say(t("run.continueRefused", { why: notContinued }));
        return undefined;
      }
      const cannot = instanceRefusal(error);
      if (cannot !== undefined) {
        refusedIn(instance.key, cannot);
        say(t(REFUSED_WORDS[cannot], { label: instance.label }));
        return undefined;
      }
      const found = folderRefusal(error);
      if (found === undefined) say(t("row.openFailed"));
      return found;
    };

    const folderSaid = (found: FolderRefusal, anyway: () => void, choose?: ToastAction): void => {
      if (MARKER_REASONS.has(found.reason)) {
        say(t("row.openMarker", markerWords(found)), {
          label: { id: "row.openAnyway" },
          run: anyway,
        });
      } else if (found.reason === "other_machine") {
        say(t("row.openElsewhere"), choose);
      } else if (found.folder === undefined) {
        say(t("row.openWorkFolder"));
      } else {
        say(t("row.openFolder", { reason: found.reason, folder: found.folder }), choose);
      }
    };

    const copyRefused = (error: unknown): void => {
      // The service made no brief: nothing reached the clipboard to be refused there.
      if (live.failed(error)) return;
      const readOnly = readOnlyReason(error);
      say(
        readOnly === undefined
          ? t("row.copyNotMade")
          : t("row.copyReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) }),
      );
    };

    return { toClipboard, openInT3, opened, refused, folderSaid, copyRefused };
  }, [api, live, say, settings, t, list, refusedIn, toClipboard]);
}
