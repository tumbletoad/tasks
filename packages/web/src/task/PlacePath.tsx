// A task's place named by its projects from the top down, so two places that share a name read as
// two. The whole path where it fits; where it does not, the top, a cut and as many of the levels
// nearest the task as fit, with the whole path as the tip.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { classes } from "../app/css.ts";
import { useT, type Translate } from "../i18n/intl.tsx";
import css from "./PlacePath.module.css";

const styles = classes(css, ["path"]);

/** The path with `cut` levels below the top left out, the cut marked. */
export function pathText(titles: readonly string[], cut: number, t: Translate): string {
  const shown = cut === 0 ? titles : [titles[0] ?? "", "…", ...titles.slice(1 + cut)];
  if (shown.length === 0) return "";
  return shown.reduce((above, title) => t("fact.areaProject", { area: above, project: title }));
}

export function PlacePath({ titles }: { readonly titles: readonly string[] }) {
  const t = useT();
  const ref = useRef<HTMLSpanElement>(null);
  const whole = pathText(titles, 0, t);
  // `at`: the width of the box around it when it was last cut. Only a wider box starts again from
  // the whole path, since a box that fits its words narrows once they are cut.
  const [fit, setFit] = useState({ whole, cut: 0, at: 0 });
  const cut = fit.whole === whole ? fit.cut : 0;
  useLayoutEffect(() => {
    const span = ref.current;
    if (span === null || cut >= titles.length - 2 || span.scrollWidth <= span.clientWidth) return;
    setFit({ whole, cut: cut + 1, at: span.parentElement?.clientWidth ?? 0 });
  });
  useEffect(() => {
    const box = ref.current?.parentElement;
    if (box === null || box === undefined) return;
    // A new object each time: a narrower box renders again, and the check above cuts further.
    const observer = new ResizeObserver(() => {
      setFit((f) => (box.clientWidth > f.at ? { ...f, cut: 0, at: 0 } : { ...f }));
    });
    observer.observe(box);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <span
      ref={ref}
      className={styles.path}
      dir="auto"
      data-part="place-path"
      {...(cut === 0 ? {} : { "data-tip": whole })}
    >
      {pathText(titles, cut, t)}
    </span>
  );
}
