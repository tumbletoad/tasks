// Run on a project or the space: an agent works through what is under it in the background and logs
// on it. Run uses the agent the space last ran with here, else the first that runs, and its menu
// offers the others, as a task's does. The newest run shows below the heading as a task's run
// shows (RunBody): its state with Stop, its answer, and Continue; one that ended asking takes the
// person's answer under its question (Reply), a run of its own that quotes the question.
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { FilesOf } from "../panel/context.ts";
import { Button } from "react-aria-components";
import type { LastUsed } from "@ttasks/contracts/runs";
import { Refused, requestId, type Run } from "../api.ts";
import { Session } from "../context.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { useT } from "../i18n/intl.tsx";
import {
  modelName,
  picked,
  replyChoice,
  runAgent,
  runAsked,
  runFor,
  type RunChoice,
} from "../row/launch.ts";
import { sayMsg } from "../row/say.ts";
import { refusedBy, useOpenAnswer } from "../row/useOpenAnswer.ts";
import { Latest } from "../latest.ts";
import { useLive } from "../store/hooks.ts";
import { AgentMenu } from "../task/AgentMenu.tsx";
import { Reply } from "../task/Reply.tsx";
import { RunBody } from "../task/RunBody.tsx";
import { mergeRuns, runners, runRefusal, runView, withStops } from "../task/runs.ts";
import { runName, unansweredRuns } from "../views/unanswered.ts";
import { AppMark } from "./AppMark.tsx";
import css from "./ProjectScreen.module.css";
import { classes } from "./css.ts";
import { useMachine } from "./machine.ts";
import { useToast } from "./frame.ts";

const styles = classes(css, ["add", "runs", "long", "short"]);

/** How often the runs are read again while one may still work, or a read failed. */
const RUNS_REREAD_MS = 60_000;

/**
 * Starts a run on `on` (a project's ID, or `space`) with the chosen agent and model, the person's
 * words or none.
 * Until the service answers, also after a reload, the same Run carries the same request ID, as a
 * task's does, so a press again is that run. Resolves with the run, or undefined when none started.
 */
function useStartRun(on: string): (choice: RunChoice, text?: string) => Promise<Run | undefined> {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  return useCallback(
    (choice, text) => {
      const { instance } = choice;
      const name = runName(live.spaceId ?? "", on);
      const id = unansweredRuns.idFor(name, runAsked(choice, text));
      return api.startRun(on, runAgent(choice), id, text).then(
        (run) => {
          unansweredRuns.answered(name, id);
          return run;
        },
        (error: unknown) => {
          const refusedHere = error instanceof Refused && error.code !== "internal";
          if (refusedHere) unansweredRuns.refused(name, id);
          if (live.failed(error)) return undefined;
          const readOnly = readOnlyReason(error);
          say(
            !refusedHere
              ? t("run.unanswered")
              : readOnly !== undefined
                ? t("run.readOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) })
                : t("run.refused", {
                    ...runRefusal(error).words,
                    label: instance.label,
                    on: on === "space" ? "space" : "project",
                  }),
          );
          return undefined;
        },
      );
    },
    [api, live, on, say, t],
  );
}

/** Run, with the menu of the other agents that run: beside Open (NodeOpen). */
export function NodeRunButton({
  on,
  name,
  last,
  ran,
}: {
  readonly on: string;
  readonly name: string;
  readonly last: LastUsed;
  /** The service took a run of this choice: Run names it from now on. */
  readonly ran: (choice: RunChoice) => void;
}) {
  const t = useT();
  const list = runners(useLive().instances);
  const start = useStartRun(on);
  const [busy, setBusy] = useState(false);
  const { hiddenModels } = useMachine();
  const choice = runFor(list, {}, last, hiddenModels);
  if (choice === undefined) return null;
  const first = choice.instance;
  const run = (chosen: RunChoice): void => {
    setBusy(true);
    void start(chosen)
      .then((started) => {
        if (started !== undefined) ran(chosen);
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const label =
    choice.model === undefined
      ? first.label
      : t("composer.withModel", { label: first.label, model: modelName(first, choice.model) });
  return (
    <>
      <Button
        className={styles.add}
        data-part="node-run"
        aria-label={t("node.runLabel", { name, label })}
        isDisabled={busy}
        onPress={() => {
          run(choice);
        }}
      >
        <AppMark target={first.target} app={first.app} />
        <span className={styles.long}>{t("composer.run", { label })}</span>
        <span className={styles.short}>{t("node.runShort")}</span>
      </Button>
      <AgentMenu
        part="run-other"
        label={t("composer.runOther")}
        list={list}
        current={first}
        models={{ model: choice.model }}
        name={(instance) => t("composer.run", { label: instance.label })}
        held={(instance) => (busy ? t("composer.opening", { label: instance.label }) : undefined)}
        pick={(instance, model) => {
          run(picked(choice, instance, model));
        }}
      />
    </>
  );
}

/**
 * The runs on `on` (a project's ID, or `space`) as the service has them, oldest first, read again
 * when the feed says a run of it changed. Only the newest read applies, joined with what the page
 * holds, as a task's window reads them.
 */
export function useNodeRunList(on: string): {
  readonly runs: readonly Run[];
  readonly failed: boolean;
  readonly read: () => void;
  readonly hold: (run: Run) => void;
} {
  const { api, live } = useContext(Session);
  const [runs, setRuns] = useState<readonly Run[]>([]);
  const [failed, setFailed] = useState(false);
  const reads = useRef(new Latest());
  const read = useCallback(() => {
    const newest = reads.current.begin(on);
    api.runs(on).then(
      (list) => {
        if (!newest()) return;
        setRuns((known) => mergeRuns(known, list));
        setFailed(false);
      },
      (error: unknown) => {
        live.failed(error);
        // A service that runs nothing in the background has no runs to read.
        if (newest() && !api.unserved.has("launch/runs")) setFailed(true);
      },
    );
  }, [api, live, on]);
  useEffect(read, [read]);
  // Read again each minute while a run may still work (how long it is quiet goes on) or a read
  // failed, as a task's window does.
  const again = failed || runs.some((r) => runView(r, "").stoppable);
  useEffect(() => {
    if (!again) return;
    const timer = setInterval(read, RUNS_REREAD_MS);
    return () => {
      clearInterval(timer);
    };
  }, [again, read]);
  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        const node = on === "space" ? live.spaceId : on;
        if (reset || changes.some((c) => c.type === "run" && c.task === node)) read();
      }),
    [live, on, read],
  );
  const hold = useCallback((run: Run) => {
    setRuns((known) => mergeRuns(known, [run]));
  }, []);
  return { runs, failed, read, hold };
}

/**
 * The runs on `on` under its heading: every one that may still work, each with its Stop, newest
 * first, and the newest whatever it is; with `question`, only the run whose question waits, with
 * its answer's field, and once answered here the reply's own run, so the person sees the answer
 * went and how it goes (a project's small window). None until there is one.
 */
export function NodeRuns({
  on,
  question = false,
}: {
  readonly on: string;
  readonly question?: boolean;
}) {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const instances = useLive().instances;
  const start = useStartRun(on);
  const answers = useOpenAnswer();
  const { runs, failed, read, hold } = useNodeRunList(on);
  const [stops, setStops] = useState<ReadonlyMap<string, { readonly version: number }>>(new Map());
  /** The run the person's reply started here. */
  const [replied, setReplied] = useState<string>();
  const space = live.spaceId ?? "";
  const shown = withStops(runs, stops);
  const run = shown.at(-1);
  if (run === undefined) return null;
  const instanceOf = (of: Run) => instances.find((i) => i.key === of.instance);
  const labelOf = (of: Run) => instanceOf(of)?.label ?? of.instance;
  // The run whose question waits, as the service decides: the reply is its, whatever ran since.
  const asking = [...shown].reverse().find((of) => of.waits === true);
  const instance = asking === undefined ? undefined : instanceOf(asking);
  const answered = shown.find((of) => of.id === replied);
  if (question && asking === undefined && answered === undefined) return null;
  // A Stop shows the run as stopping until the service answers, as on a task.
  const stop = (of: Run): void => {
    setStops((known) => new Map(known).set(of.id, { version: of.version }));
    const answered = () => {
      setStops((known) => {
        const next = new Map(known);
        next.delete(of.id);
        return next;
      });
    };
    api.stopRun(of.id).then(
      (after) => {
        answered();
        hold(after);
        read();
      },
      (error: unknown) => {
        answered();
        if (!live.failed(error)) say(t(refusedBy(error) ? "run.stopFailed" : "run.stopUnanswered"));
        read();
      },
    );
  };
  // Continue: the run's own conversation in its app, as a task's run continues.
  const resume = (of: Run): void => {
    const instance = instanceOf(of);
    if (instance === undefined) return;
    api.openLaunch(undefined, of.instance, requestId(), { on, run: of.id }).then(
      async (opened) => {
        await answers.opened(opened, instance);
        read();
      },
      (error: unknown) => {
        if (!live.failed(error)) answers.refused(error, instance);
      },
    );
  };
  const reply = (words: string): Promise<boolean> =>
    instance === undefined || asking === undefined
      ? Promise.resolve(false)
      : start(replyChoice(instance, asking), words).then((queued) => {
          if (queued !== undefined) {
            hold(queued);
            setReplied(queued.id);
          }
          read();
          return queued !== undefined;
        });
  return (
    <FilesOf value={on === "space" ? undefined : { kind: "project", ref: on }}>
      <div className={styles.runs} data-part="node-runs">
        {failed ? (
          <p role="status" data-part="runs-failed">
            {t("thread.runsFailed")}
          </p>
        ) : null}
        {[...shown]
          .reverse()
          .filter((of) =>
            question
              ? of === asking || of === answered
              : of === run || of === asking || runView(of, "").stoppable,
          )
          .map((of) => (
            <RunBody
              key={of.id}
              run={of}
              label={labelOf(of)}
              onStop={stop}
              onContinue={resume}
              on={on === "space" ? "space" : "project"}
              {...(of === asking && instance !== undefined
                ? {
                    reply: (more) => (
                      <Reply
                        space={space}
                        owner={on === "space" ? space : on}
                        run={of.id}
                        label={labelOf(of)}
                        onSend={reply}
                      >
                        {more}
                      </Reply>
                    ),
                  }
                : {})}
            />
          ))}
      </div>
    </FilesOf>
  );
}
