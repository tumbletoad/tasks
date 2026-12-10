import { useRef } from "react";
import {
  Button,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Popover,
  SubmenuTrigger,
} from "react-aria-components";
import type { Instance } from "@ttasks/contracts/runs";
import { AppMark } from "../app/AppMark.tsx";
import { ChevronIcon as ChevronDownIcon } from "../app/Icons.tsx";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import { useMachine } from "../app/machine.ts";
import { byApp, offeredModels } from "../row/launch.ts";
import { surfaceMotion } from "../theme/motion.ts";
import css from "./Task.module.css";

const styles = classes(css, ["button", "others", "agents", "agent", "why", "more"]);

/** The submenu item that runs on the app's own model: no model ID holds white space. */
const APP_DEFAULT = " app-default";

/** The width the models' menu takes beside the agents' (`.agents`' least), with a gutter. */
const SUBMENU_ROOM_PX = 236;

/**
 * The menu beside Open or Run: every agent that can do it, grouped by app in Settings' order, the
 * button's own checked. A pick does it with that agent; one that is held says why and is off, and
 * one that refused its last try says why and tries again, where the answer offers Start or Pair.
 * Run's (`models`) lists under an agent whose app listed its models the app's default and each one
 * it offers (offeredModels), the button's own checked: a pick runs that agent on it.
 */
export function AgentMenu({
  part,
  className,
  label,
  list,
  current,
  models,
  name,
  held,
  refused,
  pick,
}: {
  readonly part: "open-other" | "run-other";
  /** How the button looks, where it is not the strip's. */
  readonly className?: string;
  readonly label: string;
  readonly list: readonly Instance[];
  readonly current: Instance;
  /** Run's: the models are offered, and `current` runs on `model`, or the app's default. */
  readonly models?: { readonly model?: string | undefined };
  /** What the item says it does: "Open in Codex · work". */
  readonly name: (instance: Instance) => string;
  /** Why an agent cannot do it now; none: every one can. */
  readonly held?: (instance: Instance) => string | undefined;
  /** Why an agent refused its last try here; it can be picked again. */
  readonly refused?: (instance: Instance) => string | undefined;
  readonly pick: (instance: Instance, model?: string) => void;
}) {
  const t = useT();
  const button = useRef<HTMLButtonElement>(null);
  const { hiddenModels } = useMachine();
  const offered = (instance: Instance) =>
    models === undefined
      ? []
      : offeredModels(
          instance,
          hiddenModels,
          instance.key === current.key ? models.model : undefined,
        );
  // The agents' menu ends where its button does: the models open beside it where the window has
  // room to its right, else above their agent (a phone).
  const beside = () =>
    window.innerWidth - (button.current?.getBoundingClientRect().right ?? 0) >= SUBMENU_ROOM_PX;
  if (list.length < 2 && !list.some((i) => offered(i).length > 0)) return null;
  return (
    <MenuTrigger>
      <Button
        ref={button}
        className={className ?? `${styles.button} ${styles.others}`}
        data-part={part}
        aria-label={label}
      >
        <ChevronDownIcon />
      </Button>
      <Popover ref={surfaceMotion} className={styles.agents} placement="bottom end" offset={4}>
        <Menu
          aria-label={label}
          selectionMode="single"
          selectedKeys={[current.key]}
          disabledKeys={list.filter((i) => held?.(i) !== undefined).map((i) => i.key)}
          onAction={(key) => {
            const instance = list.find((i) => i.key === key);
            if (instance !== undefined) pick(instance);
          }}
        >
          {byApp(list).map((group) => (
            <MenuSection key={group.app} id={group.app} aria-label={group.app}>
              {group.instances.map((instance) => {
                const why = held?.(instance) ?? refused?.(instance);
                const choices = offered(instance);
                const item = (
                  <MenuItem
                    key={instance.key}
                    id={instance.key}
                    className={styles.agent}
                    data-current={
                      choices.length > 0 && instance.key === current.key ? "" : undefined
                    }
                    textValue={name(instance)}
                  >
                    <AppMark target={instance.target} app={instance.app} />
                    <span>{name(instance)}</span>
                    {why === undefined ? null : <span className={styles.why}>{why}</span>}
                    {choices.length === 0 ? null : (
                      <span className={styles.more} aria-hidden="true">
                        <ChevronDownIcon />
                      </span>
                    )}
                  </MenuItem>
                );
                if (choices.length === 0) return item;
                const chosen =
                  instance.key === current.key ? (models?.model ?? APP_DEFAULT) : undefined;
                const side = beside();
                return (
                  <SubmenuTrigger key={instance.key}>
                    {item}
                    <Popover
                      className={styles.agents}
                      placement={side ? "end top" : "top end"}
                      offset={side ? -4 : 4}
                    >
                      <Menu
                        aria-label={name(instance)}
                        selectionMode="single"
                        selectedKeys={chosen === undefined ? [] : [chosen]}
                        onAction={(key) => {
                          pick(instance, key === APP_DEFAULT ? undefined : String(key));
                        }}
                      >
                        <MenuItem id={APP_DEFAULT} className={styles.agent}>
                          {t("composer.appDefault")}
                        </MenuItem>
                        {choices.map((model) => (
                          <MenuItem
                            key={model.id}
                            id={model.id}
                            className={styles.agent}
                            textValue={model.name}
                          >
                            {model.name}
                          </MenuItem>
                        ))}
                      </Menu>
                    </Popover>
                  </SubmenuTrigger>
                );
              })}
            </MenuSection>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}
