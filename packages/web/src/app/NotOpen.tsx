// The spaces a person cannot open now, each with what happened and what to do, in the service's
// words, and the one button that gets it out where one press does; a space another computer used
// last, waiting for its upgrade, offers Use it on this computer. Each offers Forget beside its way
// out, and an entry of a space now open from another folder offers only that. A machine whose
// only space needs recovery must never read as a machine without a space.
import type { RestoreOffer, WayOutAnswer } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { classes } from "./css.ts";
import { Forget } from "./Forget.tsx";
import css from "./NotOpen.module.css";
import type { NotOpen, ShownEntry } from "./spaces.ts";
import { UseHere } from "./UseHere.tsx";
import { withFolders } from "./folders.tsx";
import { WayOut } from "./WayOut.tsx";
import wayCss from "./WayOut.module.css";

const styles = classes(css, ["text"]);
const way = classes(wayCss, ["way"]);

/**
 * A question a space's button asks before it acts: Forget's, or Restore's with the backup it would
 * take. In a popover, which a dialog cannot stand above, the place asks it over the closed popover.
 */
export type NotOpenQuestion =
  | { readonly kind: "forget"; readonly entry: ShownEntry }
  | { readonly kind: "restore"; readonly entry: ShownEntry; readonly offer: RestoreOffer };

/** A space's buttons: its way out where one press gets it out, and Forget beside it. */
export function NotOpenButtons({
  space,
  primary = false,
  onOpened,
  onChanged,
  onAsk,
}: {
  readonly space: NotOpen;
  /** The way out is the one thing to do where it stands. */
  readonly primary?: boolean;
  /** A button got the space out: it is served now. */
  readonly onOpened: (answer: WayOutAnswer) => void;
  /** The space is in another state than the place says: the list is read again. */
  readonly onChanged: () => void;
  readonly onAsk?: ((question: NotOpenQuestion) => void) | undefined;
}) {
  if (space.id === undefined || space.folder === undefined || space.why === "opening") return null;
  const entry = { space: space.id, folder: space.folder, name: space.name };
  const forget = (
    <Forget
      entry={entry}
      onForgotten={onChanged}
      onAsk={
        onAsk === undefined
          ? undefined
          : () => {
              onAsk({ kind: "forget", entry });
            }
      }
    />
  );
  if (space.action === undefined) return <div className={way.way}>{forget}</div>;
  return (
    <WayOut
      key={space.action}
      space={space.id}
      folder={space.folder}
      action={space.action}
      name={space.name}
      primary={primary}
      beside={forget}
      onDone={onOpened}
      onChanged={onChanged}
      {...(onAsk === undefined
        ? {}
        : {
            onOffered: (offer: RestoreOffer) => {
              onAsk({ kind: "restore", entry, offer });
            },
          })}
    />
  );
}

export function NotOpenNotes({
  spaces,
  className,
  onOpened,
  onChanged,
  onAsk,
}: {
  readonly spaces: readonly NotOpen[];
  readonly className: string;
  /** A button got a space out: it is served now. */
  readonly onOpened: (answer: WayOutAnswer) => void;
  /** A space is in another state than its note says: the list is read again. */
  readonly onChanged: () => void;
  /** The notes stand in a popover: the place asks the buttons' questions. */
  readonly onAsk?: (question: NotOpenQuestion) => void;
}) {
  const t = useT();
  return spaces.map((space, i) => {
    // Keyed by its entry, so a press's state stays with the space it was for when the list changes.
    const key = `${space.id ?? ""}:${space.folder ?? String(i)}`;
    if (space.usable !== undefined && space.id !== undefined && space.name !== undefined) {
      return <UseHere key={key} space={space.id} name={space.name} copy={space.usable} />;
    }
    const words = space.message ?? t("space.way", { why: space.why });
    const text =
      space.openFrom !== undefined && space.name !== undefined && space.folder !== undefined
        ? t("space.otherEntry", { name: space.name, open: space.openFrom, folder: space.folder })
        : space.name === undefined
          ? t("space.unnamedNotOpen", { way: words })
          : t("space.notOpen", { name: space.name, way: words });
    return (
      <div key={key} className={className} data-part="not-open" data-why={space.why}>
        <p className={styles.text} dir="auto">
          {withFolders(text)}
        </p>
        <NotOpenButtons space={space} onOpened={onOpened} onChanged={onChanged} onAsk={onAsk} />
      </div>
    );
  });
}
