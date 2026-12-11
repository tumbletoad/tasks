// What a tab says above its views about the copy of its space it shows, before the person acts: a
// restored copy, with its folder, the backup it came from and the ways out; a space another
// computer used last, with Use it on this computer; why a space takes no change, in the service's
// words; and a copy closed or replaced since the tab loaded it, with Open again for a closed one and
// else the way to load what the space is now. The rows stay under it, so what was typed stays. A tab that loaded nothing of its space shows the page between spaces (Between.tsx).
import { useContext } from "react";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import type { LiveState } from "../store/store.ts";
import { OpenAgain } from "./closed.tsx";
import { classes } from "./css.ts";
import { openedFor } from "./opened.ts";
import css from "./SpaceBar.module.css";
import { UseHere } from "./UseHere.tsx";

const styles = classes(css, ["bar", "line"]);

/**
 * The space as a command names it: its name, which means the one folder that serves it, quoted when
 * a shell would split it; its ID when no quoting is safe.
 */
function commandWord(name: string, id: string): string {
  if (/^[\p{L}\p{N}._-]+$/u.test(name)) return name;
  return /^[\p{L}\p{N} ._-]+$/u.test(name) ? `"${name}"` : id;
}

export function SpaceBar({ state }: { readonly state: LiveState }) {
  const t = useT();
  const { live } = useContext(Session);
  const head = state.space;
  if (head === undefined) return null;
  const name = head.name;
  const folder = head.folder ?? "";
  if (state.gone !== undefined) {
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
    </div>
  );
}
