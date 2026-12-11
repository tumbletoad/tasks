import type { ReactNode } from "react";
import { classes } from "./css.ts";
import css from "./WayOut.module.css";

const styles = classes(css, ["folder"]);

/**
 * The service's words with each folder in them marked as this machine's, kept left to right. The
 * parentheses around a folder are the words', not the folder's.
 */
export function withFolders(text: string): ReactNode[] {
  return text.split(/([^\s()]*[\\/][^\s()]*)/u).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className={styles.folder} data-machine="" dir="ltr">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
