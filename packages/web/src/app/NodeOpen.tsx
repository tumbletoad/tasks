// Open and Copy on a project or the space: an agent started there reads its overview, the person's
// notes for agents and what is under it, and logs on it. The first agent app here that opens is
// the one Open uses; Copy puts the prompt on the clipboard for any other. A task's own composer
// stays the place for a task.
import { useContext, useState } from "react";
import { Button } from "react-aria-components";
import { requestId } from "../api.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { useLive } from "../store/hooks.ts";
import css from "./ProjectScreen.module.css";
import { classes } from "./css.ts";
import { useToast } from "./frame.ts";

const styles = classes(css, ["add"]);

/** `on`: a project's ID, or "space"; `name`: its title, or the space's name. */
export function NodeOpen({ on, name }: { readonly on: string; readonly name: string }) {
  const t = useT();
  const say = useToast();
  const { api } = useContext(Session);
  const instance = useLive().instances.find((each) => each.route !== undefined);
  const [busy, setBusy] = useState(false);
  const launch = (open: boolean): void => {
    setBusy(true);
    api
      .openLaunch(undefined, open ? instance?.key : undefined, requestId(), { on })
      .then(
        async (opened) => {
          if (open || opened.copy === undefined) {
            say(t("node.opened", { name, label: instance?.label ?? "" }));
            return;
          }
          await navigator.clipboard.writeText(opened.copy).then(
            () => {
              say(t("row.copied"));
            },
            () => {
              say(t("row.copyFailed"));
            },
          );
        },
        () => {
          say(t("row.openFailed"));
        },
      )
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <>
      {instance === undefined ? null : (
        <Button
          className={styles.add}
          data-part="node-open"
          aria-label={t("node.openLabel", { name, label: instance.label })}
          isDisabled={busy}
          onPress={() => {
            launch(true);
          }}
        >
          {t("node.open", { label: instance.label })}
        </Button>
      )}
      <Button
        className={styles.add}
        data-part="node-copy"
        aria-label={t("node.copyLabel", { name })}
        isDisabled={busy}
        onPress={() => {
          launch(false);
        }}
      >
        {t("node.copy")}
      </Button>
    </>
  );
}
