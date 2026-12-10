// The spaces in the folder new spaces go to that this machine does not list: a person who had
// TTasks before, or forgot a space, finds theirs by name where a space is opened, and one press
// opens it the way Open folder does. They are offered, never opened by themselves.
import { useEffect, useId, useState } from "react";
import { Button } from "react-aria-components";
import type { Api, FoundSpaces as Found, MadeSpace } from "../api.ts";
import { useT } from "../i18n/intl.tsx";
import { classes } from "./css.ts";
import { useFailure } from "./failure.ts";
import css from "./Setup.module.css";

const styles = classes(css, [
  "error",
  "found",
  "foundFolder",
  "foundItem",
  "foundList",
  "foundName",
  "foundOpen",
  "foundText",
  "label",
]);

const NOTHING: Found = { spaces: [] };

/**
 * What was found, asked afresh each time `ask` turns on: undefined until the answer comes, and
 * nothing when it fails.
 */
export function useFoundSpaces(api: Pick<Api, "foundSpaces">, ask = true): Found | undefined {
  const [found, setFound] = useState<Found | undefined>();
  useEffect(() => {
    if (!ask) return;
    let current = true;
    const settle = (answer: Found) => {
      if (current) setFound(answer);
    };
    api.foundSpaces().then(settle, () => {
      settle(NOTHING);
    });
    return () => {
      current = false;
      setFound(undefined);
    };
  }, [api, ask]);
  return found;
}

/** Whether anything was found to offer. */
export const anyFound = (found: Found | undefined): boolean =>
  found !== undefined && found.spaces.length > 0;

export function FoundSpaces({
  api,
  found,
  onMade,
  busy,
  onBusy,
  className,
}: {
  readonly api: Pick<Api, "openSpace">;
  readonly found: Found | undefined;
  readonly onMade: (space: MadeSpace, opened?: string) => void;
  /** A space of the form is opening: no second press starts another. */
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly className?: string;
}) {
  const t = useT();
  const id = useId();
  const failure = useFailure();
  const [error, setError] = useState<string | undefined>();
  if (found === undefined || found.spaces.length === 0) return null;

  const open = (folder: string) => {
    if (busy) return;
    onBusy(true);
    setError(undefined);
    api
      .openSpace(folder)
      .then(
        (made) => {
          onMade(made, folder);
        },
        (failed: unknown) => {
          setError(failure(failed, t("start.openFailed")));
        },
      )
      .finally(() => {
        onBusy(false);
      });
  };

  return (
    <div
      className={[styles.found, className].filter(Boolean).join(" ")}
      data-part="found-spaces"
      aria-busy={busy}
    >
      <p id={`${id}-label`} className={styles.label}>
        {t("start.found")}
      </p>
      <ul className={styles.foundList} aria-labelledby={`${id}-label`}>
        {found.spaces.map((space, k) => (
          <li key={space.folder}>
            <Button
              className={styles.foundItem}
              aria-label={t("start.openFound", { name: space.name })}
              aria-describedby={`${id}-${String(k)}`}
              isDisabled={busy}
              onPress={() => {
                open(space.folder);
              }}
            >
              <span className={styles.foundText}>
                <span className={styles.foundName} dir="auto">
                  {space.name}
                </span>
                <span
                  id={`${id}-${String(k)}`}
                  className={styles.foundFolder}
                  data-machine=""
                  dir="ltr"
                >
                  {space.folder}
                </span>
              </span>
              <span className={styles.foundOpen} aria-hidden="true">
                {t("start.open")}
              </span>
            </Button>
          </li>
        ))}
      </ul>
      {error === undefined ? null : (
        <p className={styles.error} role="alert" data-machine="">
          {error}
        </p>
      )}
    </div>
  );
}
