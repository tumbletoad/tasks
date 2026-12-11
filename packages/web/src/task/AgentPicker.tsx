// The agent chip of the prompt bar: the agent Run works with, and one menu to choose it. The menu
// has three columns, the agents by app, the chosen agent's models but those hidden in Settings,
// and that model's reasoning levels, and under them a row of what else a run of it can switch: the
// app's faster service and ultracode where the model offers them, and the run's access. A pick changes the choice and Run
// runs it. It closes the menu once nothing to its right is left to choose.
//
// Up and Down move in a column and a typed letter goes to the row it starts, Left and Right move
// between the columns, and a long list scrolls in its column.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  Button,
  Dialog,
  DialogTrigger,
  Header,
  ListBox,
  ListBoxItem,
  ListBoxSection,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
  Text,
  type Key,
} from "react-aria-components";
import { DEFAULT_RUN_PERMISSION, RUN_PERMISSIONS, type Instance } from "@ttasks/contracts/runs";
import { AppMark } from "../app/AppMark.tsx";
import { useMachine } from "../app/machine.ts";
import { CheckIcon, ChevronIcon } from "../app/Icons.tsx";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import {
  ACCESS_WORDS,
  OPTION_WORDS,
  accountOf,
  byApp,
  modelName,
  offeredModel,
  picked,
  offeredModels,
  wordsFor,
  type RunChoice,
} from "../row/launch.ts";
import { BoltIcon, ShieldIcon, WorkflowIcon } from "../row/icons.tsx";
import { surfaceMotion } from "../theme/motion.ts";
import css from "./AgentPicker.module.css";

const styles = classes(css, [
  "chip",
  "name",
  "effort",
  "menu",
  "columns",
  "column",
  "heading",
  "list",
  "item",
  "side",
  "foot",
  "speed",
  "option",
  "access",
  "levels",
  "level",
]);

/** The row of the app's own model or effort level: no ID a program gives holds white space. */
const APP_DEFAULT = " app-default";

/** What the chip says: the model, after the account where the app has more than one here. */
function choiceName({ instance, model }: RunChoice): string {
  if (model === undefined) return instance.label;
  const account = accountOf(instance);
  const name = modelName(instance, model);
  return account === undefined ? name : `${account} · ${name}`;
}

export function AgentPicker({
  list,
  choice,
  onChoose,
  className,
  below = false,
}: {
  /** The agents that can run, in Settings' order. */
  readonly list: readonly Instance[];
  readonly choice: RunChoice;
  readonly onChoose: (choice: RunChoice) => void;
  /** Added to the chip's own, to fit the row it stands in. */
  readonly className?: string;
  /**
   * The menu opens under the chip from its left edge, kept inside the window it stands in, as in a
   * routine's window and form; else above it, from its right edge, as over the prompt bar.
   */
  readonly below?: boolean;
}) {
  const t = useT();
  const { hiddenModels } = useMachine();
  const [open, setOpen] = useState(false);
  const columns = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [boundary, setBoundary] = useState<Element>();
  const { instance, model, effort } = choice;
  const listed = offeredModel(instance, model);
  const efforts = listed?.efforts ?? [];
  const offers = listed?.options ?? {};
  const named = choiceName(choice);
  const effortName = (level: string) => t("run.effort", { effort: level });
  /** The access, named on the chip when it is not full access. */
  const limited =
    choice.permission === DEFAULT_RUN_PERMISSION
      ? undefined
      : t(ACCESS_WORDS[choice.permission].name);

  // A pick in the access menu leaves focus on the page for a moment before it returns to the
  // menu: an Escape then is the picker's, and must not reach the window, which would close.
  useEffect(() => {
    if (!open) return;
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.target !== document.body) return;
      event.preventDefault();
      setOpen(false);
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);

  /** Takes `next`, if it changes the choice, and closes the menu when `done`. */
  const choose = (next: RunChoice | undefined, done: boolean) => {
    if (next !== undefined) onChoose(next);
    if (done) setOpen(false);
  };
  // Left and Right go to the column beside, on its chosen row.
  const across = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const lists = [...(columns.current?.querySelectorAll<HTMLElement>('[role="listbox"]') ?? [])];
    const at = lists.findIndex((one) => one.contains(event.target as Node));
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const step = (event.key === "ArrowRight") !== rtl ? 1 : -1;
    const next = lists[at + step];
    if (at === -1 || next === undefined) return;
    event.preventDefault();
    next.focus();
  };
  const single = (keys: "all" | Set<Key>): string | undefined =>
    keys === "all" ? undefined : ([...keys][0] as string | undefined);
  // A pick of the row already chosen empties the list's selection (none: `key` undefined). It
  // changes nothing, and closes the menu as that pick would.
  const pickAccount = (key: string | undefined) => {
    const next = key === undefined ? instance : list.find((one) => one.key === key);
    if (next === undefined) return;
    const done = offeredModels(next, hiddenModels, undefined).length === 0;
    choose(next.key === instance.key ? undefined : picked(choice, next), done);
  };
  const pickModel = (key: string | undefined) => {
    const next = key === undefined ? model : key === APP_DEFAULT ? undefined : key;
    const done = (offeredModel(instance, next)?.efforts ?? []).length === 0;
    choose(next === model ? undefined : picked(choice, instance, next), done);
  };
  const pickEffort = (key: string | undefined) => {
    const next = key === undefined ? effort : key === APP_DEFAULT ? undefined : key;
    choose(next === effort ? undefined : { ...choice, effort: next }, true);
  };

  return (
    <DialogTrigger
      isOpen={open}
      onOpenChange={(next) => {
        if (next && below) setBoundary(trigger.current?.closest('[role="dialog"]') ?? undefined);
        setOpen(next);
      }}
    >
      <Button
        ref={trigger}
        className={className === undefined ? styles.chip : `${styles.chip} ${className}`}
        data-part="agent"
        aria-label={t("composer.agent", {
          agent: [named, effort && effortName(effort), limited].filter(Boolean).join(", "),
        })}
        data-tip={t("composer.agentTip")}
      >
        <AppMark target={instance.target} app={instance.app} />
        <span className={styles.name}>{named}</span>
        {effort === undefined ? null : <span className={styles.effort}>{effortName(effort)}</span>}
        {limited === undefined ? null : (
          <span className={styles.effort} data-part="agent-access">
            {limited}
          </span>
        )}
        <ChevronIcon />
      </Button>
      <Popover
        ref={surfaceMotion}
        className={styles.menu}
        placement={below ? "bottom start" : "top end"}
        offset={8}
        {...(boundary === undefined ? {} : { boundaryElement: boundary })}
      >
        <Dialog aria-label={t("composer.agentMenu")} data-part="agent-menu">
          <div ref={columns} className={styles.columns} onKeyDown={across}>
            <Column heading={undefined}>
              {/* The picker opens on the chosen agent, so the arrows go from there. */}
              <ListBox
                autoFocus
                aria-label={t("composer.agents")}
                className={styles.list}
                data-part="agent-accounts"
                selectionMode="single"
                escapeKeyBehavior="none"
                selectedKeys={[instance.key]}
                onSelectionChange={(keys) => {
                  pickAccount(single(keys));
                }}
              >
                {byApp(list).map((group) => (
                  <ListBoxSection key={group.app} id={group.app}>
                    <Header className={styles.heading}>{group.app}</Header>
                    {group.instances.map((one) => (
                      <ListBoxItem
                        key={one.key}
                        id={one.key}
                        className={styles.item}
                        textValue={accountOf(one) ?? one.label}
                      >
                        <AppMark target={one.target} app={one.app} />
                        <span className={styles.name}>{accountOf(one) ?? one.label}</span>
                        <Check />
                      </ListBoxItem>
                    ))}
                  </ListBoxSection>
                ))}
              </ListBox>
            </Column>
            <Column heading={t("composer.model")}>
              <ListBox
                aria-label={t("composer.model")}
                className={styles.list}
                data-part="agent-models"
                selectionMode="single"
                escapeKeyBehavior="none"
                selectedKeys={[model ?? APP_DEFAULT]}
                onSelectionChange={(keys) => {
                  pickModel(single(keys));
                }}
              >
                <ListBoxItem
                  id={APP_DEFAULT}
                  className={styles.item}
                  textValue={t("composer.appDefault")}
                >
                  <span className={styles.name}>{t("composer.appDefault")}</span>
                  <Check />
                </ListBoxItem>
                {offeredModels(instance, hiddenModels, model).map((one) => (
                  <ListBoxItem
                    key={one.id}
                    id={one.id}
                    className={styles.item}
                    textValue={one.name}
                  >
                    <span className={styles.name}>{one.name}</span>
                    <Check />
                  </ListBoxItem>
                ))}
              </ListBox>
            </Column>
            <Column heading={t("composer.reasoning")}>
              <ListBox
                aria-label={t("composer.reasoning")}
                className={styles.list}
                data-part="agent-efforts"
                selectionMode="single"
                escapeKeyBehavior="none"
                selectedKeys={[effort ?? APP_DEFAULT]}
                onSelectionChange={(keys) => {
                  pickEffort(single(keys));
                }}
              >
                <ListBoxItem
                  id={APP_DEFAULT}
                  className={styles.item}
                  textValue={t("composer.effortDefault")}
                >
                  <span className={styles.name}>{t("composer.effortDefault")}</span>
                  <Check />
                </ListBoxItem>
                {efforts.map((level) => (
                  <ListBoxItem
                    key={level}
                    id={level}
                    className={styles.item}
                    textValue={effortName(level)}
                  >
                    <span className={styles.name}>{effortName(level)}</span>
                    <Check />
                  </ListBoxItem>
                ))}
              </ListBox>
            </Column>
          </div>
          <div className={styles.foot} data-part="agent-options">
            {offers.fast === undefined ? null : (
              <span className={styles.speed} role="group" aria-label={t("composer.speed")}>
                {[false, true].map((fast) => (
                  <button
                    key={String(fast)}
                    type="button"
                    data-part={fast ? "option-fast" : "option-standard"}
                    aria-pressed={(choice.options?.fast ?? offers.fast) === fast}
                    data-tip={fast ? t(OPTION_WORDS.fast.tip) : undefined}
                    onClick={() => {
                      onChoose({ ...choice, options: { ...choice.options, fast } });
                    }}
                  >
                    {fast ? <BoltIcon /> : null}
                    {fast ? t(OPTION_WORDS.fast.name) : t("composer.standard")}
                  </button>
                ))}
              </span>
            )}
            {offers.ultracode === undefined ? null : (
              <button
                type="button"
                className={styles.option}
                data-part="option-ultracode"
                aria-pressed={choice.options?.ultracode ?? offers.ultracode}
                data-tip={t(OPTION_WORDS.ultracode.tip)}
                onClick={() => {
                  const ultracode = !(choice.options?.ultracode ?? offers.ultracode);
                  onChoose({ ...choice, options: { ...choice.options, ultracode } });
                }}
              >
                <WorkflowIcon />
                {t(OPTION_WORDS.ultracode.name)}
              </button>
            )}
            <Access choice={choice} onChoose={onChoose} />
          </div>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}

function Column({
  heading,
  children,
}: {
  readonly heading: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className={styles.column}>
      {heading === undefined ? null : (
        <div className={styles.heading} aria-hidden="true">
          {heading}
        </div>
      )}
      {children}
    </div>
  );
}

/** The mark of the chosen row. */
function Check() {
  return (
    <span className={styles.side}>
      <CheckIcon />
    </span>
  );
}

/** The run's access, at the row's end: a menu of the three, each with what it lets a run do. */
function Access({
  choice,
  onChoose,
}: {
  readonly choice: RunChoice;
  readonly onChoose: (choice: RunChoice) => void;
}) {
  const t = useT();
  const now = choice.permission;
  return (
    <MenuTrigger>
      <Button
        className={`${styles.option} ${styles.access}`}
        data-part="option-access"
        aria-label={t("composer.access", { access: t(ACCESS_WORDS[now].name) })}
      >
        <ShieldIcon />
        {t(ACCESS_WORDS[now].name)}
        <ChevronIcon />
      </Button>
      <Popover className={styles.levels} placement="top end" offset={6}>
        <Menu
          aria-label={t("composer.accessMenu")}
          selectionMode="single"
          selectedKeys={[now]}
          onAction={(key) => {
            const permission = RUN_PERMISSIONS.find((one) => one === key);
            if (permission !== undefined) onChoose({ ...choice, permission });
          }}
        >
          {RUN_PERMISSIONS.map((one) => (
            <MenuItem
              key={one}
              id={one}
              className={styles.level}
              textValue={t(ACCESS_WORDS[one].name)}
            >
              <Text slot="label">{t(ACCESS_WORDS[one].name)}</Text>
              <Text slot="description">{t(ACCESS_WORDS[one].tip, wordsFor(choice.instance))}</Text>
            </MenuItem>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}
