// What a tab says above its views about the copy of its space it shows, before the person acts: a
// restored copy, with its folder, the backup it came from and the ways out; a space another
// computer used last, with Use it on this computer; why a space takes no change, in the service's
// words, with the button that ends it where one press does (a failed upgrade); and a copy closed or replaced since the tab loaded it, with the way to load what the space
// is now. A tab that loaded nothing of its space says why in its view (UseHere.tsx NotShown).
import { useContext } from "react";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import type { LiveState } from "../store/store.ts";
import { classes } from "./css.ts";
import { openedFor } from "./opened.ts";
import css from "./SpaceBar.module.css";
import { isWay } from "./spaces.ts";
import { UseHere } from "./UseHere.tsx";
import { WayOut } from "./WayOut.tsx";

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
        <p className={styles.line} data-machine="">
          {t("space.gone", { why: state.gone.why, name, folder: state.gone.folder ?? folder })}
        </p>
        <button
          type="button"
          onClick={() => {
            location.reload();
          }}
        >
          {t("space.goneLoad", { name })}
        </button>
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
  const action = readOnly?.action;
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
      {isWay(action) && head.folder !== undefined ? (
        <WayOut
          space={head.id}
          folder={head.folder}
          action={action}
          name={name}
          onDone={(answer) => {
            openedFor(answer.id, answer.copy);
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
