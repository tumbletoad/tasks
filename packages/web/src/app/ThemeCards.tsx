// The three looks as cards, each with the page drawn small in its own colours: Settings'
// Appearance and the first opening's last step. A choice shows at once and is this machine's.
import { useEffect, useRef, useState } from "react";
import { Label, RadioButton, RadioField, RadioGroup } from "react-aria-components";
import { Refused } from "../api.ts";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { isThemeChoice, THEME_CHOICES, type ThemeChoice } from "../theme/preference.ts";
import type { ThemeName } from "../theme/tokens.ts";
import { classes } from "./css.ts";
import { useMachine } from "./machine.ts";
import css from "./Settings.module.css";

const styles = classes(css, [
  "card",
  "group",
  "label",
  "menu",
  "name",
  "note",
  "page",
  "press",
  "sample",
  "screen",
  "status",
  "themes",
]);

const LABELS: Readonly<Record<ThemeChoice, readonly [MessageId, MessageId]>> = {
  sumi: ["settings.sumi", "settings.sumiNote"],
  washi: ["settings.washi", "settings.washiNote"],
  system: ["settings.system", "settings.systemNote"],
};

/**
 * Why a setting was not saved: machine.toml changed meanwhile, a terminal went away or the network
 * failed, and trying again helps; any other refusal is machine.toml's, and trying again does not.
 */
export const failure = (error: unknown): MessageId =>
  error instanceof Refused && error.code !== "conflict" && error.code !== "not_found"
    ? "settings.fileProblem"
    : "settings.failed";

export function ThemeCards({
  label,
  focused = false,
}: {
  /** Shown above the cards; a string names the group without showing. */
  readonly label: { readonly shown: string } | { readonly hidden: string };
  /** The chosen card takes the focus when it shows, so the arrows choose and Enter goes on. */
  readonly focused?: boolean;
}) {
  const t = useT();
  const machine = useMachine();
  const [failed, setFailed] = useState<MessageId | undefined>(undefined);
  const group = useRef<HTMLDivElement>(null);
  const focus = useRef(focused);
  useEffect(() => {
    if (focus.current) group.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
  }, []);
  return (
    <RadioGroup
      ref={group}
      className={styles.group}
      value={machine.theme}
      {...("hidden" in label ? { "aria-label": label.hidden } : {})}
      onChange={(value) => {
        if (isThemeChoice(value)) {
          setFailed(undefined);
          machine.setTheme(value).catch((error: unknown) => {
            setFailed(failure(error));
          });
        }
      }}
    >
      {"shown" in label ? <Label className={styles.label}>{label.shown}</Label> : null}
      <div className={styles.themes}>
        {THEME_CHOICES.map((choice) => {
          const [name, note] = LABELS[choice];
          return (
            <RadioField key={choice} value={choice}>
              <RadioButton className={styles.card}>
                <span className={styles.sample} aria-hidden="true">
                  <Screen theme={choice === "sumi" ? "sumi" : "washi"} />
                  {choice === "system" ? <Screen theme="sumi" half /> : null}
                </span>
                <span className={styles.name}>{t(name)}</span>
                <span className={styles.note}>{t(note)}</span>
              </RadioButton>
            </RadioField>
          );
        })}
      </div>
      {failed === undefined ? null : (
        <p className={styles.status} role="alert">
          {t(failed)}
        </p>
      )}
    </RadioGroup>
  );
}

/**
 * The page drawn small in one theme's own tokens: the side menu with the current view, two lines
 * of text and a button. System's card lays Sumi's half over Washi's.
 */
function Screen({ theme, half = false }: { readonly theme: ThemeName; readonly half?: boolean }) {
  return (
    <span className={styles.screen} data-theme-sample={theme} data-half={half || undefined}>
      <span className={styles.menu}>
        <span />
        <span />
        <span />
      </span>
      <span className={styles.page}>
        <span />
        <span />
        <span className={styles.press} />
      </span>
    </span>
  );
}
