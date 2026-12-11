// The spaces a person cannot open now, each with what happened and what to do, in the service's
// words, and the one button that gets it out where one press does; a space another computer used
// last, waiting for its upgrade, offers Use it on this computer. Each offers Forget, and an old
// entry of a space now open from another folder offers only that. A machine whose only space
// needs recovery must never read as a machine without a space.
import type { WayOutAnswer } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { classes } from "./css.ts";
import { Forget, type ForgetEntry } from "./Forget.tsx";
import css from "./NotOpen.module.css";
import type { NotOpen } from "./spaces.ts";
import { UseHere } from "./UseHere.tsx";
import { withFolders } from "./folders.tsx";
import { WayOut } from "./WayOut.tsx";
import wayCss from "./WayOut.module.css";

const styles = classes(css, ["text"]);
const way = classes(wayCss, ["way"]);

export function NotOpenNotes({
  spaces,
  className,
  onOpened,
  onChanged,
  onForget,
}: {
  readonly spaces: readonly NotOpen[];
  readonly className: string;
  /** A button got a space out: it is served now. */
  readonly onOpened: (answer: WayOutAnswer) => void;
  /** A space is in another state than its note says: the list is read again. */
  readonly onChanged: () => void;
  /** Forget asks through the place: the notes stand in a popover, which a dialog cannot cover. */
  readonly onForget?: (entry: ForgetEntry) => void;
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
        ? t("space.oldEntry", { name: space.name, open: space.openFrom, folder: space.folder })
        : space.name === undefined
          ? t("space.unnamedNotOpen", { way: words })
          : t("space.notOpen", { name: space.name, way: words });
    const forget =
      space.id === undefined || space.folder === undefined || space.why === "opening" ? null : (
        <Forget
          entry={{ space: space.id, folder: space.folder, name: space.name }}
          onForgotten={onChanged}
          onAsk={onForget}
        />
      );
    return (
      <div key={key} className={className} data-part="not-open" data-why={space.why}>
        <p className={styles.text} dir="auto">
          {withFolders(text)}
        </p>
        {space.action === undefined || space.id === undefined || space.folder === undefined ? (
          forget === null ? null : (
            <div className={way.way}>{forget}</div>
          )
        ) : (
          <WayOut
            key={space.action}
            space={space.id}
            folder={space.folder}
            action={space.action}
            name={space.name}
            beside={forget}
            onDone={onOpened}
            onChanged={onChanged}
          />
        )}
      </div>
    );
  });
}
