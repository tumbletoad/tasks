// An agent app's account in Settings, opened from its row in Agent apps: the models its program
// lists, each with a switch for the agent picker. Switching one off hides it from the picker in the
// prompt bar and in a routine; a model the app lists later shows by itself, and a choice that names
// a hidden model keeps it. Each switch saves at once (machine.toml `agents.hidden_models`).
import { useEffect, useRef } from "react";
import { Button, Heading, SwitchButton, SwitchField } from "react-aria-components";
import { hiddenModel } from "@ttasks/contracts/preferences";
import type { Instance } from "@ttasks/contracts/runs";
import { useT } from "../i18n/intl.tsx";
import { useLive } from "../store/hooks.ts";
import { AppMark } from "./AppMark.tsx";
import type { AppRow } from "./apps.ts";
import { classes } from "./css.ts";
import { useToast } from "./frame.ts";
import { NextIcon, PreviousIcon } from "./Icons.tsx";
import { useMachine } from "./machine.ts";
import { useRestore } from "./restore.ts";
import settingsCss from "./Settings.module.css";
import css from "./Setup.module.css";
import { failure } from "./ThemeCards.tsx";

const styles = classes(css, [
  "account",
  "back",
  "entry",
  "count",
  "head",
  "home",
  "lead",
  "model",
  "models",
  "modelId",
  "name",
  "note",
]);
const switches = classes(settingsCss, ["switch", "track", "thumb", "name"]);

/** The instance of `key` here when it runs: only a run chooses a model. */
function useRunner(key: string): Instance | undefined {
  return useLive().instances.find((i) => i.key === key && i.runs === true);
}

/** How many of the instance's models the picker lists, and how many it has. */
function counted(instance: Instance, hidden: readonly string[]) {
  const models = instance.models ?? [];
  const count = models.filter((m) => hidden.includes(hiddenModel(instance.key, m.id))).length;
  return { total: models.length, hidden: count };
}

/** The way from an app's row to its account's models; none for an app that does not run. */
export function ModelsEntry({
  instance: key,
  onOpen,
}: {
  readonly instance: string;
  readonly onOpen: () => void;
}) {
  const t = useT();
  const { hiddenModels } = useMachine();
  const instance = useRunner(key);
  if (instance === undefined) return null;
  const { total, hidden } = counted(instance, hiddenModels);
  return (
    <Button className={styles.entry} data-part="models-entry" data-instance={key} onPress={onOpen}>
      <span>{t("apps.models")}</span>
      <span className={styles.count}>
        {instance.models === undefined
          ? null
          : t("apps.modelsShown", { shown: total - hidden, total })}
      </span>
      <NextIcon />
    </Button>
  );
}

/** The account's page: its models, each with a switch for the picker. */
export function AgentModels({
  row,
  instance: key,
  headingLevel,
  onBack,
}: {
  readonly row: AppRow;
  readonly instance: string;
  readonly headingLevel: 2 | 3;
  readonly onBack: () => void;
}) {
  const t = useT();
  const say = useToast();
  const machine = useMachine();
  const instance = useRunner(key);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  const mine = (entry: string) => entry.startsWith(`${key}/`);
  const save = (change: (list: readonly string[]) => readonly string[]) => {
    machine.changeHiddenModels(change).catch((error: unknown) => {
      say(t(failure(error)));
    });
  };
  const count = instance === undefined ? undefined : counted(instance, machine.hiddenModels);
  // Undo puts back what Restore took from this account alone, onto the list as it is then.
  useRestore((count?.hidden ?? 0) > 0, async () => {
    let removed: readonly string[] = [];
    await machine.changeHiddenModels((list) => {
      removed = list.filter(mine);
      return list.filter((entry) => !mine(entry));
    });
    return async () => {
      await machine.changeHiddenModels((list) => [
        ...list,
        ...removed.filter((entry) => !list.includes(entry)),
      ]);
    };
  });

  const models = instance?.models;
  const app = instance?.app ?? row.label;
  return (
    <section className={styles.account} data-part="agent-models-page" data-instance={key}>
      <Button className={styles.back} onPress={onBack}>
        <PreviousIcon />
        {t("apps.title")}
      </Button>
      <div className={styles.head}>
        <Heading level={headingLevel} ref={heading} tabIndex={-1} className={styles.name}>
          <AppMark target={row.app} app={row.label} />
          {row.label}
        </Heading>
        {row.home === null ? null : (
          <span className={styles.home} data-machine="" dir="ltr">
            {row.home}
          </span>
        )}
      </div>
      <p className={styles.lead}>{t("apps.modelsLead", { app })}</p>
      {instance === undefined ? (
        <p className={styles.note}>{t("apps.modelsNoRun", { label: row.label })}</p>
      ) : models === undefined || models.length === 0 ? (
        <p className={styles.note}>{t("apps.modelsUnknown", { app })}</p>
      ) : (
        <>
          <p className={styles.note} data-part="models-count">
            {t("apps.modelsCount", count ?? { total: 0, hidden: 0 })}
          </p>
          <ul className={styles.models} aria-label={t("apps.models")}>
            {models.map((model) => {
              const entry = hiddenModel(key, model.id);
              const shown = !machine.hiddenModels.includes(entry);
              return (
                <li key={model.id} className={styles.model}>
                  <SwitchField
                    isSelected={shown}
                    onChange={(on) => {
                      save((list) => {
                        const rest = list.filter((e) => e !== entry);
                        return on ? rest : [...rest, entry];
                      });
                    }}
                  >
                    <SwitchButton className={switches.switch} data-model={model.id}>
                      <span className={switches.track} aria-hidden="true">
                        <span className={switches.thumb} />
                      </span>
                      <span className={switches.name}>{model.name}</span>
                      {model.name === model.id ? null : (
                        <span className={styles.modelId} dir="ltr">
                          {model.id}
                        </span>
                      )}
                    </SwitchButton>
                  </SwitchField>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
