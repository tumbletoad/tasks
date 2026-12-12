// Open, Run and Copy on a project or the space, Copy as an icon: an agent started there reads its overview, the person's
// notes for agents and what is under it, and logs on it. Open uses the agent app the space last
// opened in here, else the first in Settings' order, and its menu offers the others, as a task's
// does; the answer is told as a task's is (useOpenAnswer). A task's own window stays the place
// for a task.
import { useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Button } from "react-aria-components";
import type { Instance, LastUsed } from "@ttasks/contracts/runs";
import { requestId } from "../api.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { afterRun, agentFor, openers, startsRun } from "../row/launch.ts";
import { CopyIcon } from "../row/icons.tsx";
import { refusedBy, useOpenAnswer } from "../row/useOpenAnswer.ts";
import { useLive } from "../store/hooks.ts";
import { AgentMenu } from "../task/AgentMenu.tsx";
import { receiptText } from "../task/Thread.tsx";
import { toolClass } from "../window/Window.tsx";
import { AppMark } from "./AppMark.tsx";
import css from "./ProjectScreen.module.css";
import { classes } from "./css.ts";
import { useToast } from "./frame.ts";
import { NodeRunButton } from "./NodeRun.tsx";

const styles = classes(css, ["add", "launch", "tools", "long", "short"]);
const NONE: LastUsed = {};

/**
 * `on`: a project's ID, or "space"; `name`: its title, or the space's name; `tools`: the icons
 * that follow Copy.
 */
export function NodeOpen({
  on,
  name,
  tools,
}: {
  readonly on: string;
  readonly name: string;
  readonly tools?: ReactNode;
}) {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const opens = openers(useLive().instances);
  // Unknown until the first read answers or fails: until then nothing of it shows but its place,
  // since Open's agent and Run's model both come from it.
  const [read, setRead] = useState<LastUsed>();
  const last = read ?? NONE;
  const [cannot, setCannot] = useState<ReadonlyMap<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const refusedIn = useCallback((instance: string, why: string | undefined) => {
    setCannot((before) => {
      if (before.get(instance) === why) return before;
      const next = new Map(before);
      if (why === undefined) next.delete(instance);
      else next.set(instance, why);
      return next;
    });
  }, []);
  const answers = useOpenAnswer(refusedIn);
  // The space's last choice here, as a task's Open reads it when the task has none.
  const readLast = useCallback(() => {
    api.busy().then(
      (reply) => {
        setRead(reply.last);
      },
      () => {
        setRead((before) => before ?? NONE);
      },
    );
  }, [api]);
  useEffect(readLast, [readLast]);
  // A run started elsewhere, in another tab or at the terminal, is the space's last choice now.
  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        if (reset || changes.some(startsRun)) readLast();
      }),
    [live, readLast],
  );
  const first = agentFor(opens, "open", {}, last);

  const open = (instance: Instance, markFolder = false): void => {
    setBusy(true);
    api
      .openLaunch(undefined, instance.key, requestId(), { on, markFolder })
      .then(
        async (opened) => {
          const { receipt } = opened;
          readLast();
          if (receipt.state === "failed") {
            // T3 Code's own refusals are told by the answer, with Start or Pair.
            const t3 = ["model_unavailable", "no_default_model", "pairing_denied"];
            if (!t3.includes(receipt.reason ?? "")) {
              say(receiptText(receipt, instance.label, t) ?? t("row.openFailed"));
            }
          } else {
            say(t("node.opened", { name, label: instance.label }));
          }
          await answers.opened(opened, instance);
        },
        (error: unknown) => {
          if (live.failed(error)) return;
          if (!refusedBy(error)) {
            say(t("row.openUnanswered", { label: instance.label }));
            return;
          }
          const found = answers.refused(error, instance);
          if (found !== undefined) {
            answers.folderSaid(found, () => {
              open(instance, true);
            });
          }
        },
      )
      .finally(() => {
        setBusy(false);
      });
  };

  const copy = (): void => {
    setBusy(true);
    api
      .openLaunch(undefined, undefined, requestId(), { on })
      .then(
        async ({ copy: text }) => {
          if (text !== undefined) await answers.toClipboard(text);
        },
        (error: unknown) => {
          answers.copyRefused(error);
        },
      )
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <>
      <div className={styles.launch} data-reading={read === undefined || undefined}>
        {first === undefined ? null : (
          <>
            <Button
              className={styles.add}
              data-part="node-open"
              aria-label={t("node.openLabel", { name, label: first.label })}
              isDisabled={busy}
              onPress={() => {
                open(first);
              }}
            >
              <AppMark target={first.target} app={first.app} />
              <span className={styles.long}>{t("node.open", { label: first.label })}</span>
              <span className={styles.short}>{t("node.openShort")}</span>
            </Button>
            <AgentMenu
              part="open-other"
              label={t("composer.openOther")}
              list={opens}
              current={first}
              name={(instance) => t("row.openIn", { label: instance.label })}
              held={(instance) =>
                busy ? t("composer.opening", { label: instance.label }) : undefined
              }
              refused={(instance) => {
                const why = cannot.get(instance.key);
                return why === undefined ? undefined : t("composer.refused", { why });
              }}
              pick={(instance) => {
                open(instance);
              }}
            />
          </>
        )}
        <NodeRunButton
          on={on}
          name={name}
          last={last}
          ran={(choice) => {
            setRead((before) => afterRun(before ?? NONE, choice));
          }}
        />
      </div>
      <div className={styles.tools} data-reading={read === undefined || undefined}>
        <Button
          className={toolClass}
          data-part="node-copy"
          aria-label={t("node.copyLabel", { name })}
          data-tip={t("node.copyLabel", { name })}
          isDisabled={busy}
          onPress={copy}
        >
          <CopyIcon />
        </Button>
        {tools}
      </div>
    </>
  );
}
