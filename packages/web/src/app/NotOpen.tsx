// The spaces a person cannot open now, each with what happened and what to do, in the service's
// words, and the one button that gets it out where one press does; a space another computer used
// last, waiting for its upgrade, offers Use it on this computer. A machine whose only space
// needs recovery must never read as a machine without a space.
import type { WayOutAnswer } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { classes } from "./css.ts";
import css from "./NotOpen.module.css";
import type { NotOpen } from "./spaces.ts";
import { UseHere } from "./UseHere.tsx";
import { WayOut, withFolders } from "./WayOut.tsx";

const styles = classes(css, ["text"]);

export function NotOpenNotes({
  spaces,
  className,
  onOpened,
  onChanged,
}: {
  readonly spaces: readonly NotOpen[];
  readonly className: string;
  /** A button got a space out: it is served now. */
  readonly onOpened: (answer: WayOutAnswer) => void;
  /** A space is in another state than its note says: the list is read again. */
  readonly onChanged: () => void;
}) {
  const t = useT();
  return spaces.map((space, i) => {
    // Keyed by its entry, so a press's state stays with the space it was for when the list changes.
    const key = `${space.id ?? ""}:${space.folder ?? String(i)}`;
    if (space.usable !== undefined && space.id !== undefined && space.name !== undefined) {
      return <UseHere key={key} space={space.id} name={space.name} copy={space.usable} />;
    }
    const way = space.message ?? t("space.way", { why: space.why });
    return (
      <div
        key={key}
        className={className}
        data-part="not-open"
        data-why={space.why}
      >
        <p className={styles.text} dir="auto">
          {withFolders(
            space.name === undefined
              ? t("space.unnamedNotOpen", { way })
              : t("space.notOpen", { name: space.name, way }),
          )}
        </p>
        {space.action === undefined ||
        space.id === undefined ||
        space.folder === undefined ? null : (
          <WayOut
            key={space.action}
            space={space.id}
            folder={space.folder}
            action={space.action}
            name={space.name}
            onDone={onOpened}
            onChanged={onChanged}
          />
        )}
      </div>
    );
  });
}
