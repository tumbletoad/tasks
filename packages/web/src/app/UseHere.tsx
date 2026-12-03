// A space another computer used last, or an earlier install of TTasks on this one: what it is, and
// the one action that makes it this computer's, where the person is. The service makes a backup,
// claims the copy the tab shows and opens it again, upgraded when it is older; the tab then loads
// the copy it answers with. And what a tab says when it shows nothing of its space: why, in the
// service's words, never a command to look the reason up.
import { useEffect, useState } from "react";
import { Button } from "react-aria-components";
import { useT } from "../i18n/intl.tsx";
import type { Gone } from "../store/store.ts";
import { classes } from "./css.ts";
import { useFailure } from "./failure.ts";
import { openedFor } from "./opened.ts";
import { useMachineApi } from "./session.tsx";
import setup from "./Setup.module.css";
import { listSpaces, usableHere, type SpaceItem } from "./spaces.ts";
import css from "./UseHere.module.css";

const styles = classes(css, ["caution", "error", "lead", "offer", "status", "title", "why"]);
const buttons = classes(setup, ["primary", "secondary"]);

export function UseHere({
  space,
  name,
  copy,
}: {
  readonly space: string;
  readonly name: string;
  /** The copy the tab shows: the claim takes that one, or none. */
  readonly copy: string;
}) {
  const t = useT();
  const api = useMachineApi();
  const failure = useFailure();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const use = () => {
    if (working) return;
    setWorking(true);
    setError(undefined);
    api.claimSpace(space, copy).then(
      (made) => {
        openedFor(made.id, made.copy);
        location.reload();
      },
      async (failed: unknown) => {
        const said = failure(failed, t("useHere.failed"));
        // A reply lost after the claim was made: what the space is now decides what is shown.
        const now = await listSpaces(api).then(
          (list) => list.spaces.find((s) => s.id === space),
          () => undefined,
        );
        if (now !== undefined && !usableHere(now, copy)) {
          location.reload();
          return;
        }
        setWorking(false);
        setError(said);
      },
    );
  };

  return (
    <section className={styles.offer} data-part="use-here" aria-labelledby="use-here-title">
      <p id="use-here-title" className={styles.title} dir="auto">
        {t("useHere.what", { name })}
      </p>
      <p className={styles.lead}>{t("useHere.lead")}</p>
      <Button className={buttons.primary} isDisabled={working} onPress={use}>
        {t("useHere.action")}
      </Button>
      <p className={styles.status} role="status" dir="auto">
        {working ? t("useHere.working", { name }) : null}
      </p>
      {error === undefined ? null : (
        <p className={styles.error} role="alert" dir="auto">
          {error}
        </p>
      )}
      <p className={styles.caution}>{t("useHere.caution")}</p>
    </section>
  );
}

/**
 * A tab that shows nothing of its space: the service could not send it (another computer's older
 * space, a space not open), or the folder it was opened for is not what is served now. What the
 * space is now, as the service lists it, decides what it says.
 */
export function NotShown({
  space,
  copy,
  gone,
}: {
  readonly space: string;
  /** The copy the tab was opened for, if any. */
  readonly copy: string | undefined;
  readonly gone: Gone | undefined;
}) {
  const t = useT();
  const api = useMachineApi();
  const [row, setRow] = useState<SpaceItem | "none" | undefined>();
  useEffect(() => {
    let current = true;
    listSpaces(api).then(
      (list) => {
        if (current) setRow(list.spaces.find((s) => s.id === space) ?? "none");
      },
      () => {
        if (current) setRow("none");
      },
    );
    return () => {
      current = false;
    };
  }, [api, space]);
  if (row === undefined) return null;
  const listed = row === "none" ? undefined : row;
  if (listed?.copy !== undefined && usableHere(listed, copy)) {
    return <UseHere space={space} name={listed.name} copy={listed.copy} />;
  }
  // The copy the tab was opened for is still what is served: why it is not shown.
  const same = listed !== undefined && (copy === undefined || listed.copy === copy);
  const why =
    same && listed.message !== undefined
      ? listed.message
      : gone !== undefined
        ? t("space.goneBeforeLoad", { why: gone.why === "closed" ? "closed" : "other" })
        : t("app.noSpace");
  return (
    <section
      className={styles.offer}
      data-part={gone !== undefined && !same ? "gone" : "not-shown"}
    >
      <p className={styles.why} dir="auto" {...(/[\\/]/u.test(why) ? { "data-machine": "" } : {})}>
        {why}
      </p>
      <Button
        className={buttons.secondary}
        onPress={() => {
          location.reload();
        }}
      >
        {t("space.goneBeforeLoadLoad")}
      </Button>
    </section>
  );
}
