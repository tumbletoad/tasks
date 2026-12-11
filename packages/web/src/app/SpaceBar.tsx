// What a tab says above its views about the copy of its space it shows, before the person acts: a
// restored copy, with its folder, the backup it came from and the ways out; a space another
// computer used last, with Use it on this computer; why a space takes no change, in the service's
// words, with Restore for a damaged one; and a copy closed or replaced since the tab loaded it, with Open again for a closed one and
// else the way to load what the space is now. The rows stay under it, so what was typed stays. A tab that loaded nothing of its space shows the page between spaces (Between.tsx).
import { useContext, useState } from "react";
import type { RestoreOffer } from "../api.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import type { LiveState } from "../store/store.ts";
import { OpenAgain } from "./closed.tsx";
import { classes } from "./css.ts";
import { openedFor } from "./opened.ts";
import css from "./SpaceBar.module.css";
import { commandWord } from "./spaces.ts";
import { RestoreDialog } from "./Restore.tsx";
import { UseHere } from "./UseHere.tsx";
import { WayOut } from "./WayOut.tsx";

const styles = classes(css, ["bar", "line"]);

export function SpaceBar({ state }: { readonly state: LiveState }) {
  // Restore's question stands beside the bar, not in it: the restore replaces the copy the tab
  // shows, and while the question is open it is the message, so the bar says nothing of that.
  const [offer, setOffer] = useState<RestoreOffer | undefined>();
  const head = state.space;
  return (
    <>
      <Bar state={state} asking={offer !== undefined} onOffered={setOffer} />
      {offer === undefined || head?.folder === undefined ? null : (
        <RestoreDialog
          space={head.id}
          folder={head.folder}
          name={head.name}
          offer={offer}
          onDone={(answer) => {
            // The space is open again, as a new copy: the tab loads it.
            openedFor(answer.id, answer.copy);
            location.reload();
          }}
          onChanged={() => {
            location.reload();
          }}
          onClose={() => {
            setOffer(undefined);
          }}
        />
      )}
    </>
  );
}

function Bar({
  state,
  asking,
  onOffered,
}: {
  readonly state: LiveState;
  /** Restore's question is open. */
  readonly asking: boolean;
  readonly onOffered: (offer: RestoreOffer) => void;
}) {
  const t = useT();
  const { live } = useContext(Session);
  const head = state.space;
  if (head === undefined) return null;
  const name = head.name;
  const folder = head.folder ?? "";
  if (state.gone !== undefined) {
    if (asking) return null;
    return (
      <div className={styles.bar} role="status" data-part="gone" dir="auto">
        {/* The words name a folder, but not of a closed space. */}
        <p className={styles.line} data-machine={state.gone.why === "closed" ? undefined : ""}>
          {t("space.gone", { why: state.gone.why, name, folder: state.gone.folder ?? folder })}
        </p>
        {state.gone.why === "closed" && head.folder !== undefined ? (
          <OpenAgain
            closed={{ id: head.id, name, folder: head.folder }}
            onOpened={(made) => {
              // Open again here: the tab loads the space where it was.
              openedFor(made.id, made.copy);
              location.reload();
            }}
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              location.reload();
            }}
          >
            {t("space.goneLoad", { name })}
          </button>
        )}
      </div>
    );
  }
  const { restored, read_only: readOnly } = head;
  if (restored === undefined && readOnly === undefined) return null;
  const copy = live.copy;
  if (readOnly?.reason === "not_authority" && copy !== undefined) {
    return <UseHere space={head.id} name={name} copy={copy} />;
  }
  // The service's words stand for the space's folder with `<folder>`: the page knows it.
  const why = readOnly?.message?.replaceAll("<folder>", folder);
  return (
    <div className={styles.bar} role="status" data-part="read-only" dir="auto">
      {restored === undefined ? null : (
        <p className={styles.line} data-part="restored" data-machine="">
          {t("space.restoredNote", {
            name,
            at: Date.parse(restored.at),
            backup: restored.backup ?? "none",
            folder,
            space: commandWord(name, head.id),
            // A claim is offered only where the service takes it: a copy read-only for its folder
            // too (a synced one) says that way out below.
            claim: readOnly?.reason === "read_only_copy" ? "yes" : "no",
          })}
        </p>
      )}
      {readOnly === undefined ||
      (restored !== undefined && readOnly.reason === "read_only_copy") ? null : (
        <p
          className={styles.line}
          data-part="read-only-why"
          data-machine={why === readOnly.message ? undefined : ""}
        >
          {why ?? t("space.readOnlyNote")}
        </p>
      )}
      {readOnly?.action === "restore" && head.folder !== undefined ? (
        <WayOut
          space={head.id}
          folder={head.folder}
          action={readOnly.action}
          name={name}
          onOffered={onOffered}
          onDone={() => {
            location.reload();
          }}
          onChanged={() => {
            location.reload();
          }}
        />
      ) : null}
    </div>
  );
}
