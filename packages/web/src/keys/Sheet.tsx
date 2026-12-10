// The shortcut sheet: every key that works in the view on screen, read from the keymap the
// handlers use, and the words a new task's text understands. `?` opens it, and Settings' "Show
// every key". Single keys that are turned off are not listed, and the sheet says where to turn
// them on.
import { createContext, Fragment, useContext, type ReactNode } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { useMachine } from "../app/machine.ts";
import { SettingsLink } from "../app/settings-address.tsx";
import { classes } from "../app/css.ts";
import { useLive } from "../store/hooks.ts";
import { actionsIn, type Binding, type KeyScope } from "./keymap.ts";
import { useKeyCaps } from "./labels.ts";
import css from "./Sheet.module.css";
import { dimMotion } from "../theme/motion.ts";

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
  "word",
]);

export const SheetContext = createContext<{ readonly open: () => void }>({
  open: () => undefined,
});

export const useSheet = () => useContext(SheetContext);

const HEADINGS: Readonly<Record<KeyScope, MessageId>> = {
  page: "keys.anywhere",
  go: "keys.goTo",
  list: "keys.inList",
  window: "keys.inWindow",
  field: "keys.inField",
  composer: "keys.inComposer",
};

const SCOPES: readonly KeyScope[] = ["page", "go", "list", "window", "field", "composer"];

/**
 * What the top field reads in a new task's words (capture/parse.ts), by example: each line's words,
 * and what they become. The effort's example is the space's own first level.
 */
const WORDS: readonly { readonly words: readonly MessageId[]; readonly label: MessageId }[] = [
  {
    words: ["keys.word.tomorrow", "keys.word.weekday", "keys.word.date", "keys.word.in"],
    label: "keys.word.due",
  },
  { words: ["keys.word.p1", "keys.word.p4"], label: "keys.word.priority" },
  { words: ["keys.word.effort"], label: "keys.word.effortLabel" },
  { words: ["keys.word.project"], label: "keys.word.projectLabel" },
  { words: ["keys.word.person"], label: "keys.word.personLabel" },
  { words: ["keys.word.star"], label: "keys.word.starLabel" },
  { words: ["keys.word.every", "keys.word.daily"], label: "keys.word.repeat" },
];

/** A group of the sheet: its heading, then its lines. */
function Group({
  id,
  heading,
  scope,
  children,
}: {
  readonly id: string;
  readonly heading: string;
  readonly scope: string;
  readonly children: ReactNode;
}) {
  return (
    <div className={styles.group} role="group" aria-labelledby={`keys-${id}`}>
      <Heading level={3} id={`keys-${id}`} className={styles.heading}>
        {heading}
      </Heading>
      <dl className={styles.list} data-scope={scope}>
        {children}
      </dl>
    </div>
  );
}

/** One binding's caps; a sequence's two keys with "then" between. */
function Caps({ binding }: { readonly binding: Binding }) {
  const t = useT();
  const caps = useKeyCaps();
  const keys = (
    <span className={styles.caps}>
      {caps(binding).map((cap) => (
        <kbd key={cap}>{cap}</kbd>
      ))}
    </span>
  );
  if (binding.after === undefined) return keys;
  return (
    <>
      <span className={styles.caps}>
        <kbd>{binding.after}</kbd>
      </span>
      <span className={styles.note}>{t("keys.then")}</span>
      {keys}
    </>
  );
}

export function Sheet({
  isOpen,
  onOpenChange,
}: {
  readonly isOpen: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const { singleKeys } = useMachine();
  const actions = actionsIn(SCOPES, singleKeys);
  const effort = useLive().scales.efforts[0]?.key ?? "";
  return (
    <ModalOverlay
      ref={dimMotion}
      className={styles.overlay}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
    >
      <Modal className={styles.sheet}>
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
              <Group key={scope} id={scope} heading={t(HEADINGS[scope])} scope={scope}>
                {here.map((action) => (
                  <Fragment key={action.id}>
                    <dt className={styles.keys} data-action={action.id}>
                      {action.keys.map((binding, i) => (
                        <Fragment key={`${binding.key}:${String(i)}`}>
                          {i === 0 ? null : <span className={styles.note}>{t("keys.or")}</span>}
                          <Caps binding={binding} />
                        </Fragment>
                      ))}
                    </dt>
                    <dd>{t(action.label)}</dd>
                  </Fragment>
                ))}
              </Group>
            );
          })}
          <Group id="words" heading={t("keys.words")} scope="words">
            {WORDS.map(({ words, label }) => (
              <Fragment key={label}>
                <dt className={styles.keys}>
                  {words.map((word, i) => (
                    <Fragment key={word}>
                      {i === 0 ? null : <span className={styles.note}>{t("keys.or")}</span>}
                      <code className={styles.word}>{t(word, { level: effort })}</code>
                    </Fragment>
                  ))}
                </dt>
                <dd>{t(label)}</dd>
              </Fragment>
            ))}
          </Group>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
