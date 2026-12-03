// A space another computer used last, or an earlier install of TTasks on this one: what it is, and
// the one action that makes it this computer's, where the person is. The service makes a backup,
// claims the copy the tab shows and opens it again, upgraded when it is older; the tab then loads
// the space as the claim left it. And what a tab says when it shows nothing of its space: why, in the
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
import {
  listSpaces,
  usableHere,
  type SpaceItem,
  type SpaceList,
  type UnopenedSpace,
} from "./spaces.ts";
import css from "./UseHere.module.css";
import { WayOut, withFolders } from "./WayOut.tsx";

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
  const [list, setList] = useState<SpaceList | "unread" | undefined>();
  useEffect(() => {
    let current = true;
    listSpaces(api).then(
      (read) => {
        if (current) setList(read);
      },
      () => {
        if (current) setList("unread");
      },
    );
    return () => {
      current = false;
    };
  }, [api, space]);
  if (list === undefined) return null;
  const listed = list === "unread" ? undefined : list.spaces.find((s) => s.id === space);
  if (listed?.copy !== undefined && usableHere(listed, copy)) {
    return <UseHere space={space} name={listed.name} copy={listed.copy} />;
  }
  // A served copy comes first; else the entry that names the space and did not open. A space that
  // is not served has no copy, and its words are the tab's to say.
  const same =
    listed !== undefined &&
    (copy === undefined || listed.copy === undefined || listed.copy === copy);
  const away =
    list === "unread" || listed !== undefined
      ? undefined
      : list.unopened.find((s) => s.id === space);
  const said = (s: SpaceItem | UnopenedSpace) =>
    s.message ?? t("space.way", { why: s.state === "opening" ? "opening" : "other" });
  const moved = gone !== undefined || listed !== undefined;
  const why =
    list === "unread"
      ? t("space.unread")
      : same
        ? said(listed)
        : away !== undefined
          ? said(away)
          : moved
            ? t("space.goneBeforeLoad", { why: gone?.why === "closed" ? "closed" : "other" })
            : t("app.noSpace");
  const part = list !== "unread" && !same && away === undefined && moved ? "gone" : "not-shown";
  // The row whose words these are, and the one button that gets it out, when one does.
  const row = same ? listed : away;
  return (
    <section className={styles.offer} data-part={part}>
      <p className={styles.why} dir="auto">
        {withFolders(why)}
      </p>
      {row?.action !== undefined && row.folder !== undefined ? (
        <WayOut
          space={space}
          folder={row.folder}
          action={row.action}
          name={listed?.name}
          primary
          onDone={(answer) => {
            openedFor(answer.id, answer.copy);
            location.reload();
          }}
          onChanged={() => {
            location.reload();
          }}
        />
      ) : (
        <Button
          className={buttons.secondary}
          onPress={() => {
            location.reload();
          }}
        >
          {t("space.goneBeforeLoadLoad")}
        </Button>
      )}
    </section>
  );
}
