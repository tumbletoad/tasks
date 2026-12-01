// Settings > Updates: which version runs, whether a newer one is out, and Update, with the attempt
// as the service records it and its reason when it failed. A copy that does not update itself (a
// run from source, a test build) says so plainly and offers no button. While background runs work,
// Update says so and offers to wait for them; it never stops them.
import { Button, SwitchButton, SwitchField } from "react-aria-components";
import { useT, type Translate } from "../i18n/intl.tsx";
import { useMachine } from "./machine.ts";
import css from "./Settings.module.css";
import { classes } from "./css.ts";
import { offered, useUpdates, type UpdateView } from "./updates.ts";

const styles = classes(css, [
  "button",
  "description",
  "name",
  "section",
  "status",
  "switch",
  "thumb",
  "track",
]);

/** The runs' task references for the words, or "none" when no run has one. */
function tasksOf(runs: readonly { readonly task: string | null }[]): string {
  const refs = runs.flatMap((run) => (run.task === null ? [] : [run.task]));
  return refs.length === 0 ? "none" : refs.join(", ");
}

/** What the service says of the update now: the attempt first, then the newest version known. */
function updateStatus(t: Translate, view: UpdateView): string {
  const attempt = view.attempt;
  if (attempt?.state === "downloading" || attempt?.state === "updating") {
    return t("updates.running", { version: attempt.to });
  }
  if (attempt?.state === "failed") {
    return t("updates.failed", { version: attempt.to, message: attempt.message });
  }
  if (attempt?.state === "updated" && attempt.to === view.installed) {
    return attempt.attention > 0
      ? t("updates.attention", { version: attempt.to, count: attempt.attention })
      : t("updates.updated", { version: attempt.to });
  }
  if (view.newer !== null) return t("updates.available", { version: view.newer });
  if (view.checking) return t("updates.checking");
  if (view.checkFailed !== null) return t("updates.checkFailed", { message: view.checkFailed });
  return view.check ? t("updates.newest") : t("updates.off");
}

export function Updates() {
  const t = useT();
  const updates = useUpdates(useMachine().api);
  const view = updates.view;
  if (view === undefined) return null;
  const installed = view.installed ?? "";
  if (!view.eligible) {
    return (
      <section className={styles.section} data-part="updates">
        <p className={styles.description}>{t("updates.installed", { version: installed })}</p>
        <p className={styles.description}>{t("updates.notHere")}</p>
      </section>
    );
  }
  const version = offered(view);
  const runs = updates.runs;
  return (
    <section className={styles.section} data-part="updates">
      <p className={styles.description}>{t("updates.installed", { version: installed })}</p>
      <p className={styles.status} role="status">
        {updates.refused ?? updateStatus(t, view)}
      </p>
      {version === null ? null : runs === undefined ? (
        <Button
          className={styles.button}
          isPending={updates.pending === "update"}
          onPress={() => {
            updates.update(false);
          }}
        >
          {t("updates.update", { version })}
        </Button>
      ) : (
        <>
          <p className={styles.description}>
            {t("updates.runs", {
              count: runs.length,
              tasks: tasksOf(runs),
            })}
          </p>
          <Button
            className={styles.button}
            isPending={updates.pending === "update"}
            onPress={() => {
              updates.update(true);
            }}
          >
            {t("updates.wait", { count: runs.length })}
          </Button>
        </>
      )}
      <Button
        className={styles.button}
        isPending={updates.pending === "check" || view.checking}
        onPress={updates.check}
      >
        {t("updates.checkNow")}
      </Button>
      <SwitchField
        isSelected={view.check}
        aria-describedby="settings-updates-check"
        onChange={updates.setCheck}
      >
        <SwitchButton className={styles.switch}>
          <span className={styles.track} aria-hidden="true">
            <span className={styles.thumb} />
          </span>
          <span className={styles.name}>{t("updates.check")}</span>
        </SwitchButton>
      </SwitchField>
      <p id="settings-updates-check" className={styles.description}>
        {t("updates.checkNote")}
      </p>
    </section>
  );
}
