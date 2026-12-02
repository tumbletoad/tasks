// Settings > Updates: which version runs, what the last look for a newer one found, and Update,
// with the attempt as the service records it and its reason when it failed. A copy that does not
// update itself (a run from source, a test build) says so plainly and offers no button. While
// background runs work, Update says so and offers to wait for them; it never stops them. Once the
// service runs the new version, the section says so and offers Reload, here where the person is.
import { Button, SwitchButton, SwitchField } from "react-aria-components";
import { useT, type Translate } from "../i18n/intl.tsx";
import { useMachine } from "./machine.ts";
import { useRestore } from "./restore.ts";
import css from "./Settings.module.css";
import { classes } from "./css.ts";
import { offered, updating, useUpdates, type UpdatesState, type UpdateView } from "./updates.ts";

const styles = classes(css, [
  "button",
  "description",
  "name",
  "section",
  "setting",
  "status",
  "switch",
  "thumb",
  "track",
]);

/** What the last look for a newer version found: not yet, when, or why it did not work. */
function checkLine(t: Translate, view: UpdateView): string {
  if (view.checking) return t("updates.checking");
  const checked = view.checked;
  if (checked === null) return view.check ? t("updates.notChecked") : t("updates.off");
  if (!checked.ok) return t("updates.checkFailed", { at: checked.at, message: checked.message });
  return view.newer === null
    ? t("updates.newest", { at: checked.at })
    : t("updates.available", { version: view.newer, at: checked.at });
}

/**
 * The update itself: a start not confirmed yet, then the service's record of the attempt. The
 * page's own words of a refused press stand only until the service records a later attempt.
 */
function attemptLine(t: Translate, s: UpdatesState): string | undefined {
  if (s.pressed !== undefined) return t("updates.starting");
  const attempt = s.view?.attempt ?? null;
  const answer = s.answer;
  if (answer?.kind === "refused" && !updating(s.view) && answer.attempt === (attempt?.id ?? null)) {
    return answer.said ?? t("updates.unreachable");
  }
  if (attempt === null) return undefined;
  switch (attempt.state) {
    case "downloading":
    case "updating":
      return t("updates.running", { version: attempt.to });
    case "failed":
      return t("updates.failed", { version: attempt.to, message: attempt.message });
    case "updated":
      if (attempt.to !== s.view?.installed) return undefined;
      return attempt.attention > 0
        ? t("updates.attention", { version: attempt.to, count: attempt.attention })
        : t("updates.updated", { version: attempt.to });
  }
}

export function Updates() {
  const t = useT();
  const updates = useUpdates(useMachine().api, { inSight: true });
  const view = updates.view;
  useRestore(view?.eligible === true && !view.check && !updates.replaced, async () => {
    await updates.setCheck(true);
    return () => updates.setCheck(false);
  });
  if (updates.replaced) {
    return (
      <section className={styles.section} data-part="updates">
        <p className={styles.status} role="status">
          {t("updates.replaced")}
        </p>
        <Button
          className={styles.button}
          onPress={() => {
            location.reload();
          }}
        >
          {t("app.reload")}
        </Button>
      </section>
    );
  }
  if (view === undefined) return null;
  const version = view.installed ?? view.running;
  if (!view.eligible) {
    return (
      <section className={styles.section} data-part="updates">
        <p className={styles.description}>{t("updates.installed", { version })}</p>
        <p className={styles.description}>{t("updates.notHere")}</p>
      </section>
    );
  }
  const newer = updates.pressed === undefined && !updating(view) ? offered(view) : null;
  const runs = updates.answer?.kind === "runs" ? updates.answer : undefined;
  const attempt = attemptLine(t, updates);
  return (
    <section className={styles.section} data-part="updates">
      <p className={styles.description}>{t("updates.installed", { version })}</p>
      <p className={styles.description}>{checkLine(t, view)}</p>
      <p className={styles.status} role="status">
        {attempt}
      </p>
      {newer === null ? null : runs === undefined ? (
        <Button
          className={styles.button}
          data-primary=""
          onPress={() => {
            updates.update(false);
          }}
        >
          {t("updates.update", { version: newer })}
        </Button>
      ) : (
        <>
          <p className={styles.description}>
            {t("updates.runs", {
              count: runs.count,
              tasks: runs.tasks.length === 0 ? "none" : runs.tasks.join(", "),
            })}
          </p>
          <Button
            className={styles.button}
            data-primary=""
            onPress={() => {
              updates.update(true);
            }}
          >
            {t("updates.wait", { count: runs.count })}
          </Button>
        </>
      )}
      <Button
        className={styles.button}
        isPending={updates.calling === "check" || view.checking}
        onPress={updates.check}
      >
        {t("updates.checkNow")}
      </Button>
      <div className={styles.setting} data-setting="updates-check">
        <SwitchField
          isSelected={view.check}
          aria-describedby="settings-updates-check"
          onChange={(on) => {
            // A refusal shows in the page's status line.
            updates.setCheck(on).catch(() => undefined);
          }}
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
      </div>
    </section>
  );
}
