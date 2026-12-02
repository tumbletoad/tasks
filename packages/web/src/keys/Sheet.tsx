// The shortcut sheet: every key that works in the view on screen, read from the keymap the
// handlers use. `?` opens it, and Settings' "Show every key". Single keys that are turned off are
// not listed, and the sheet says where to turn them on.
import { createContext, Fragment, useContext } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { useMachine } from "../app/machine.ts";
import { SettingsLink } from "../app/settings-address.tsx";
import { classes } from "../app/css.ts";
import { actionsIn, type KeyScope } from "./keymap.ts";
import { useKeyCaps } from "./labels.ts";
import css from "./Sheet.module.css";
import { dimMotion, windowMotion } from "../theme/motion.ts";

const styles = classes(css, [
  "body",
  "caps",
  "group",
  "heading",
  "keys",
  "list",
  "note",
  "overlay",
  "sheet",
  "title",
]);

export const SheetContext = createContext<{ readonly open: () => void }>({
  open: () => undefined,
});

export const useSheet = () => useContext(SheetContext);

const HEADINGS: Readonly<Record<KeyScope, MessageId>> = {
  page: "keys.anywhere",
  list: "keys.inList",
  field: "keys.inField",
  composer: "keys.inComposer",
};

const SCOPES: readonly KeyScope[] = ["page", "list", "field", "composer"];

export function Sheet({
  isOpen,
  onOpenChange,
}: {
  readonly isOpen: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const caps = useKeyCaps();
  const { singleKeys } = useMachine();
  const actions = actionsIn(SCOPES, singleKeys);
  return (
    <ModalOverlay
      ref={dimMotion}
      className={styles.overlay}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
    >
      <Modal ref={windowMotion} className={styles.sheet}>
        {/* Named by aria-label, as the drawer is: named through its heading, the dialog crashed
            Firefox's page process when axe read its name. */}
        <Dialog className={styles.body} aria-label={t("keys.sheet")}>
          <Heading level={2} className={styles.title}>
            {t("keys.sheet")}
          </Heading>
          {singleKeys ? null : (
            <p className={styles.note}>
              {t("keys.off")}
              <SettingsLink
                section="keyboard"
                onClick={() => {
                  onOpenChange(false);
                }}
              >
                {t("keys.turnOn")}
              </SettingsLink>
            </p>
          )}
          {SCOPES.map((scope) => {
            const here = actions.filter((action) => action.scope === scope);
            if (here.length === 0) return null;
            return (
              <div
                key={scope}
                className={styles.group}
                role="group"
                aria-labelledby={`keys-${scope}`}
              >
                <Heading level={3} id={`keys-${scope}`} className={styles.heading}>
                  {t(HEADINGS[scope])}
                </Heading>
                <dl className={styles.list} data-scope={scope}>
                  {here.map((action) => (
                    <Fragment key={action.id}>
                      <dt className={styles.keys} data-action={action.id}>
                        {action.keys.map((binding, i) => (
                          <Fragment key={`${binding.key}:${String(i)}`}>
                            {i === 0 ? null : <span className={styles.note}>{t("keys.or")}</span>}
                            <span className={styles.caps}>
                              {caps(binding).map((cap) => (
                                <kbd key={cap}>{cap}</kbd>
                              ))}
                            </span>
                          </Fragment>
                        ))}
                      </dt>
                      <dd>{t(action.label)}</dd>
                    </Fragment>
                  ))}
                </dl>
              </div>
            );
          })}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
