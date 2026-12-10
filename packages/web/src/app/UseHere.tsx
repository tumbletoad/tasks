// A space another computer used last, or an earlier install of TTasks on this one: what it is, and
// the one action that makes it this computer's, where the person is. The service makes a backup,
// claims the copy the tab shows and opens it again, upgraded when it is older; the tab then loads
// the space as the claim left it.
import { useState } from "react";
import { Button } from "react-aria-components";
import { useT } from "../i18n/intl.tsx";
import { classes } from "./css.ts";
import { useFailure } from "./failure.ts";
import { openedFor } from "./opened.ts";
import { useMachineApi } from "./session.tsx";
import setup from "./Setup.module.css";
import { listSpaces, usableHere } from "./spaces.ts";
import css from "./UseHere.module.css";

const styles = classes(css, ["caution", "error", "lead", "offer", "status", "title"]);
const buttons = classes(setup, ["primary"]);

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
        // The claim may have been made with its reply lost: the offer comes back only when the
        // service says this copy is still another computer's; anything else loads the tab again.
        const still = await listSpaces(api).then(
          (list) =>
            usableHere(
              list.spaces.find((s) => s.id === space),
              copy,
            ),
          () => false,
        );
        if (!still) {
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
