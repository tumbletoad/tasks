// Settings: how TTasks behaves for the person on this machine, in a window over the view, its
// sections listed on the left under a search for any setting, and one shown at a time, its path in
// the header. Every control changes something at once; a page whose settings differ from how they
// came offers Restore defaults in the header, with Undo after it. Only what works is here. The
// agent apps are the one exception: switches that change other apps' settings wait for Apply. Each
// section says where what it holds lives: this machine's file, this window, or the space. Updates
// says which version runs, whether a newer one is out, and updates to it, or plainly that this copy
// does not update itself.
import { useParams } from "@tanstack/react-router";
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Button,
  Label,
  RadioButton,
  RadioField,
  RadioGroup,
  SwitchButton,
  SwitchField,
  Text,
} from "react-aria-components";
import { Refused, type TerminalView, type ViewFiles } from "../api.ts";
import { Session } from "../context.ts";
import { useT, type MessageId, type Translate } from "../i18n/intl.tsx";
import { useSheet } from "../keys/Sheet.tsx";
import { actionOf } from "../keys/keymap.ts";
import { useKeyLabel } from "../keys/labels.ts";
import {
  DEFAULT_THEME,
  isThemeChoice,
  THEME_CHOICES,
  type ThemeChoice,
} from "../theme/preference.ts";
import type { ThemeName } from "../theme/tokens.ts";
import { WindowFrame, WindowOverlay } from "../window/Window.tsx";
import { AgentApps } from "./AgentApps.tsx";
import { EffortLevels } from "./EffortLevels.tsx";
import { useToast } from "./frame.ts";
import { RestoreIcon, SectionIcon } from "./Icons.tsx";
import { useMachine } from "./machine.ts";
import { Turns } from "./turns.ts";
import { Phones } from "./Phones.tsx";
import { RestoreContext, useRestore, type Restore } from "./restore.ts";
import { useScale } from "./scale.ts";
import { SettingsFind } from "./SettingsFind.tsx";
import { Updates } from "./Updates.tsx";
import css from "./Settings.module.css";
import { classes } from "./css.ts";
import {
  SECTION_NAMES,
  SECTIONS,
  SettingsLink,
  useSettings,
  type Section,
} from "./settings-address.tsx";
import type { Findable } from "./settings-find.ts";

const styles = classes(css, [
  "button",
  "card",
  "description",
  "dot",
  "flush",
  "folder",
  "group",
  "label",
  "menu",
  "name",
  "note",
  "option",
  "options",
  "page",
  "press",
  "restore",
  "sample",
  "screen",
  "section",
  "sections",
  "setting",
  "settings",
  "status",
  "step",
  "steps",
  "switch",
  "themes",
  "thumb",
  "track",
  "where",
]);

const LABELS: Readonly<Record<ThemeChoice, readonly [MessageId, MessageId]>> = {
  sumi: ["settings.sumi", "settings.sumiNote"],
  washi: ["settings.washi", "settings.washiNote"],
  system: ["settings.system", "settings.systemNote"],
};

/** An adapter's word as the catalogue's select takes it. */
const word = (app: string) => app.replaceAll("-", "_");

/**
 * Why a setting was not saved: machine.toml changed meanwhile, a terminal went away or the network
 * failed, and trying again helps; any other refusal is machine.toml's, and trying again does not.
 */
const failure = (error: unknown): MessageId =>
  error instanceof Refused && error.code !== "conflict" && error.code !== "not_found"
    ? "settings.fileProblem"
    : "settings.failed";

const VIEWS: Readonly<Record<Section, () => ReactNode>> = {
  appearance: () => <Appearance />,
  keyboard: () => <Keyboard />,
  apps: () => <Apps />,
  terminal: () => <Terminal />,
  updates: () => <Updates />,
  phones: () => <PhonesHere />,
  levels: () => <EffortLevels />,
  files: () => <FilesHere />,
};

/** The sections kept in this machine's file alone; the others say whose they are themselves. */
const MACHINE: ReadonlySet<Section> = new Set(["appearance", "keyboard", "terminal", "updates"]);

/** The heading of the window `inside` is in: where focus rests when nothing else should hold it. */
const headingOf = (inside: Element | null): HTMLElement | null | undefined =>
  inside?.closest("[data-window]")?.querySelector<HTMLElement>('[data-part="window-heading"]');

/** Settings over the view, at `section`; none shows the first, and on a phone the list. */
export function SettingsWindow({ section }: { readonly section: Section | "" }) {
  const t = useT();
  const say = useToast();
  const settings = useSettings();
  const { singleKeys } = useMachine();
  const shown = section === "" ? SECTIONS[0] : section;
  const page = t(SECTION_NAMES[shown]);
  const [restore, setRestore] = useState<Restore | undefined>(undefined);
  const offer = useCallback((next: Restore | undefined) => {
    setRestore(() => next);
  }, []);
  const [restoring, setRestoring] = useState(false);
  /** A setting a search led to; a new object for each choice, so the same one is found again. */
  const [found, setFound] = useState<{ readonly item: Findable } | undefined>(undefined);
  const field = useRef<HTMLInputElement>(null);
  const main = useRef<HTMLDivElement>(null);

  // `/` and Ctrl K search Settings while it is open, not the view behind it.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || actionOf(event, "page", singleKeys) !== "search") return;
      const input = field.current;
      // On a phone a page hides the list and its search.
      if (input === null || input.offsetParent === null) return;
      event.preventDefault();
      input.focus();
      input.select();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [singleKeys]);

  // A found setting: in view, its control focused, and marked until the next key or press. Its page
  // may still be on its way, or reading what it shows.
  useEffect(() => {
    const root = main.current;
    if (found === undefined || root === null) return;
    const setting = found.item.setting;
    if (setting === undefined) {
      headingOf(root)?.focus();
      return;
    }
    let marked: HTMLElement | undefined;
    const unmark = () => {
      marked?.removeAttribute("data-found");
      window.removeEventListener("keydown", unmark, true);
      window.removeEventListener("pointerdown", unmark, true);
    };
    const look = (): boolean => {
      const target = root.querySelector<HTMLElement>(`[data-setting="${setting}"]`);
      if (target === null) return false;
      target.scrollIntoView({ block: "nearest" });
      // Its control, or a setting without one (an explanation) itself.
      const control =
        target.querySelector<HTMLElement>("input:checked") ??
        target.querySelector<HTMLElement>("input, button, a[href]") ??
        target;
      control.focus({ preventScroll: true });
      target.setAttribute("data-found", "");
      marked = target;
      window.addEventListener("keydown", unmark, true);
      window.addEventListener("pointerdown", unmark, true);
      return true;
    };
    const observer = new MutationObserver(() => {
      if (look()) observer.disconnect();
    });
    if (!look()) observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      unmark();
    };
  }, [found]);

  const choose = (item: Findable) => {
    if (item.section !== section) settings.open(item.section);
    setFound({ item });
  };

  const restoreNow = () => {
    if (restore === undefined) return;
    setRestoring(true);
    restore()
      .then(
        (undo) => {
          // The button goes with what it restored: focus stays in the window.
          headingOf(main.current)?.focus();
          say(
            t("settings.restored", { page }),
            {
              label: { id: "toast.undo" },
              run: () => {
                undo().catch((error: unknown) => {
                  say(t(failure(error)));
                });
              },
            },
            { plain: true },
          );
        },
        (error: unknown) => {
          say(t(failure(error)));
        },
      )
      .finally(() => {
        setRestoring(false);
      });
  };

  return (
    <WindowOverlay label={t("nav.settings")} onClose={settings.close}>
      <WindowFrame
        path={
          <>
            <span>{t("nav.settings")}</span>
            <span data-sep="" aria-hidden="true" />
            <span aria-current="page">{page}</span>
          </>
        }
        back={{
          label: t("nav.settings"),
          go: () => {
            settings.open("");
          },
        }}
        menu={
          restore === undefined ? null : (
            <Button
              className={styles.restore}
              data-part="restore-defaults"
              isPending={restoring}
              onPress={restoreNow}
            >
              <RestoreIcon />
              <span>{t("settings.restore")}</span>
            </Button>
          )
        }
        onClose={settings.close}
        heading={page}
        title={null}
        id={shown}
        nav={
          <SettingsFind field={field} onChoose={choose}>
            <Sections shown={shown} />
          </SettingsFind>
        }
        listing={section === ""}
        main={
          <div ref={main} className={styles.settings} data-part={`settings-${shown}`}>
            {MACHINE.has(shown) ? <p className={styles.where}>{t("settings.where")}</p> : null}
            <RestoreContext.Provider value={offer}>{VIEWS[shown]()}</RestoreContext.Provider>
          </div>
        }
      />
    </WindowOverlay>
  );
}

/**
 * The sections, each a link to its address: one stop for Tab, the arrows, Home and End move in it,
 * and Enter opens the section.
 */
function Sections({ shown }: { readonly shown: Section }) {
  const t = useT();
  const move = (event: KeyboardEvent<HTMLUListElement>) => {
    const links = [...event.currentTarget.querySelectorAll("a")];
    const at = links.findIndex((link) => link === document.activeElement);
    const to =
      event.key === "ArrowDown"
        ? at + 1
        : event.key === "ArrowUp"
          ? at - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? links.length - 1
              : undefined;
    if (to === undefined || at < 0) return;
    event.preventDefault();
    links[(to + links.length) % links.length]?.focus();
  };
  return (
    <nav aria-label={t("nav.settings")}>
      <ul className={styles.sections} onKeyDown={move}>
        {SECTIONS.map((section) => (
          <li key={section}>
            <SettingsLink
              section={section}
              aria-current={section === shown ? "page" : undefined}
              tabIndex={section === shown ? 0 : -1}
              data-section={section}
            >
              <SectionIcon section={section} />
              <span>{t(SECTION_NAMES[section])}</span>
            </SettingsLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * The agent apps, for the tab's space: what a new entry names. When what Open offers changed, the
 * tab takes a fresh snapshot, so the tiles show it.
 */
function Apps() {
  const { space } = useParams({ strict: false });
  const { live } = useContext(Session);
  if (space === undefined) return null;
  return (
    <AgentApps
      space={space}
      onOpenChanged={() => {
        live.refresh();
      }}
      titled={false}
    />
  );
}

/** The paired phones; a new one pairs with the tab's space. */
function PhonesHere() {
  const { space } = useParams({ strict: false });
  if (space === undefined) return null;
  return <Phones space={space} />;
}

/** The tab's space's readable files, read again for another space. */
function FilesHere() {
  const { space } = useParams({ strict: false });
  if (space === undefined) return null;
  return <ReadableFiles key={space} space={space} />;
}

type Refresh =
  | { readonly kind: "idle" }
  | { readonly kind: "running" }
  | { readonly kind: "done"; readonly renamed: number; readonly written: number }
  | { readonly kind: "failed"; readonly said: string | undefined };

/**
 * The space's readable files: where they are, when they were last written, and Refresh, which
 * gives every project's folder its name now and writes every file again. Nothing a person wrote is
 * removed, so it asks nothing first.
 */
function ReadableFiles({ space }: { readonly space: string }) {
  const t = useT();
  const { api } = useMachine();
  const [files, setFiles] = useState<ViewFiles | null | undefined>(undefined);
  const [refresh, setRefresh] = useState<Refresh>({ kind: "idle" });

  const read = useCallback(() => {
    if (api === undefined) return;
    api.viewFiles(space).then(setFiles, () => undefined);
  }, [api, space]);
  useEffect(read, [read]);

  if (files === undefined || files === null || api === undefined) return null;
  const run = () => {
    setRefresh({ kind: "running" });
    api.refreshFiles(space).then(
      (done) => {
        setRefresh({ kind: "done", ...done });
        read();
      },
      (error: unknown) => {
        setRefresh({ kind: "failed", said: error instanceof Refused ? error.said : undefined });
      },
    );
  };
  const outcome =
    refresh.kind === "done"
      ? refresh.renamed === 0 && refresh.written === 0
        ? t("files.same")
        : t("files.done", { renamed: refresh.renamed, written: refresh.written })
      : refresh.kind === "failed"
        ? (refresh.said ?? t("files.failed"))
        : "";
  return (
    <section className={styles.section} data-part="readable-files">
      <p className={styles.description}>{t("files.lead")}</p>
      <p className={styles.folder} data-machine="" dir="ltr">
        {files.folder}
      </p>
      {files.renderedAt === null ? null : (
        <p className={styles.description}>{t("files.rendered", { at: files.renderedAt })}</p>
      )}
      <Button className={styles.button} isPending={refresh.kind === "running"} onPress={run}>
        {refresh.kind === "running" ? t("files.refreshing") : t("files.refresh")}
      </Button>
      <p className={styles.status} role="status">
        {outcome}
      </p>
    </section>
  );
}

function Appearance() {
  const t = useT();
  const say = useToast();
  const machine = useMachine();
  const scale = useScale();
  useRestore(
    machine.theme !== DEFAULT_THEME || (scale !== undefined && scale.value !== 1),
    async () => {
      // Only what differs is restored, and Undo returns only that. The theme's write to the
      // service can fail, so it goes first: a refusal leaves the scale as it was.
      const theme = machine.theme;
      const before = scale?.value ?? 1;
      if (theme !== DEFAULT_THEME) await machine.setTheme(DEFAULT_THEME);
      if (before !== 1) scale?.set(1);
      return async () => {
        if (theme !== DEFAULT_THEME) await machine.setTheme(theme);
        if (before !== 1) scale?.set(before);
      };
    },
  );
  return (
    <section className={styles.section}>
      <RadioGroup
        className={`${styles.group} ${styles.setting}`}
        data-setting="theme"
        value={machine.theme}
        onChange={(value) => {
          if (isThemeChoice(value)) {
            machine.setTheme(value).catch((error: unknown) => {
              say(t(failure(error)));
            });
          }
        }}
      >
        <Label className={styles.label}>{t("settings.theme")}</Label>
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
      </RadioGroup>
      <Scale />
    </section>
  );
}

/**
 * The window's scale: one of its steps, as the keys set it too. In a browser the browser's own
 * zoom is the scale, and the page says so instead.
 */
function Scale() {
  const t = useT();
  const label = useKeyLabel();
  const scale = useScale();
  const note = useId();
  const keys = {
    larger: label({ key: "+", mod: true }),
    smaller: label({ key: "-", mod: true }),
    reset: label({ key: "0", mod: true }),
  };
  if (scale === undefined) {
    return (
      <div
        className={styles.setting}
        data-setting="scale"
        role="group"
        aria-labelledby={`${note}-label`}
        tabIndex={-1}
      >
        <span id={`${note}-label`} className={styles.label}>
          {t("settings.scale")}
        </span>
        <p className={`${styles.description} ${styles.flush}`}>
          {t("settings.scaleBrowser", keys)}
        </p>
      </div>
    );
  }
  return (
    <div className={styles.setting} data-setting="scale">
      <RadioGroup
        className={styles.group}
        orientation="horizontal"
        aria-describedby={note}
        value={String(scale.value)}
        onChange={(value) => {
          scale.set(Number(value));
        }}
      >
        <Label className={styles.label}>{t("settings.scale")}</Label>
        <div className={styles.steps}>
          {scale.steps.map((step) => (
            <RadioField key={step} value={String(step)}>
              <RadioButton className={styles.step}>
                {t("settings.scaleValue", { scale: step })}
              </RadioButton>
            </RadioField>
          ))}
        </div>
      </RadioGroup>
      <p id={note} className={`${styles.description} ${styles.flush}`}>
        {t("settings.scaleNote", keys)}
      </p>
    </div>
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

function Keyboard() {
  const t = useT();
  const say = useToast();
  const machine = useMachine();
  const sheet = useSheet();
  const label = useKeyLabel();
  useRestore(!machine.singleKeys, async () => {
    await machine.setSingleKeys(true);
    return async () => {
      await machine.setSingleKeys(false);
    };
  });
  return (
    <section className={styles.section}>
      <div className={styles.setting} data-setting="single-keys">
        <SwitchField
          isSelected={machine.singleKeys}
          aria-describedby="settings-single-keys"
          onChange={(on) => {
            machine.setSingleKeys(on).catch((error: unknown) => {
              say(t(failure(error)));
            });
          }}
        >
          <SwitchButton className={styles.switch}>
            <span className={styles.track} aria-hidden="true">
              <span className={styles.thumb} />
            </span>
            <span className={styles.name}>{t("settings.singleKeys")}</span>
          </SwitchButton>
        </SwitchField>
        <p id="settings-single-keys" className={styles.description}>
          {t("settings.singleKeysNote", { search: label({ key: "k", mod: true }) })}
        </p>
      </div>
      <div className={styles.setting} data-setting="keys">
        <Button className={styles.button} onPress={sheet.open}>
          {t("settings.showKeys")}
        </Button>
      </div>
    </section>
  );
}

/** What the page says of Open's terminal: which one, why, and what went wrong with the default. */
function terminalStatus(t: Translate, view: TerminalView): string[] {
  const used = view.used;
  if (used === null) return [t("settings.terminalNone")];
  const terminal = t("settings.terminalName", { terminal: word(used.app) });
  if (!used.found) return [t("settings.terminalMissing", { terminal })];
  const lines = [t("settings.terminalUsed", { terminal, source: used.source })];
  if (view.unread !== null) lines.push(t("settings.terminalUnread"));
  else if (view.unsupported !== null) lines.push(t("settings.terminalUnsupported"));
  return lines;
}

function Terminal() {
  const t = useT();
  const say = useToast();
  const { api } = useMachine();
  const [view, setView] = useState<TerminalView | null | undefined>(undefined);
  /** The choice on its way: shown until the service answers. */
  const [choosing, setChoosing] = useState<string | undefined>(undefined);
  const [turns] = useState(() => new Turns<TerminalView | null>());
  /** Moves on with each choice and its answer: a read begun before them would put it back. */
  const chosen = useRef(0);

  const read = useCallback(() => {
    if (api === undefined) return;
    const begun = chosen.current;
    api.terminal().then(
      (next) => {
        if (chosen.current === begun) setView(next);
      },
      () => undefined,
    );
  }, [api]);
  // Machine.toml may change in another tab or by hand: read again when the page comes back.
  useEffect(() => {
    read();
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener("focus", read);
    };
  }, [read]);

  /** Sends a choice; resolves once the service kept it, and rejects with why it did not. */
  const send = (app: string): Promise<void> => {
    if (api === undefined) return Promise.reject(new Error("No sign-in"));
    setChoosing(app);
    chosen.current += 1;
    const turn = turns.take(() => api.terminal(app));
    return turn.answer
      .then(
        (next) => {
          if (next === undefined) return;
          chosen.current += 1;
          setView(next);
        },
        (error: unknown) => {
          // The terminals found may have changed since the page read them.
          read();
          throw error;
        },
      )
      .finally(() => {
        if (turn.newest()) setChoosing(undefined);
      });
  };
  const now = choosing ?? view?.chosen;
  useRestore(now !== undefined && now !== "auto", async () => {
    const before = now ?? "auto";
    await send("auto");
    return () => send(before);
  });

  if (view === undefined || view === null || api === undefined) return null;
  const options = ["auto", ...view.installed];
  // A terminal machine.toml names that is not found here stays visible, chosen.
  if (!options.includes(view.chosen)) options.push(view.chosen);
  return (
    <section className={styles.section}>
      <RadioGroup
        className={`${styles.group} ${styles.setting}`}
        data-setting="terminal"
        value={choosing ?? view.chosen}
        onChange={(app) => {
          send(app).catch((error: unknown) => {
            say(t(failure(error)));
          });
        }}
      >
        <Label className={styles.label}>{t("settings.open")}</Label>
        <div className={styles.options}>
          {options.map((app) => (
            <RadioField key={app} value={app}>
              <RadioButton className={styles.option}>
                <span className={styles.dot} aria-hidden="true" />
                <span className={styles.name}>
                  {app === "auto"
                    ? t("settings.terminalDefault")
                    : t("settings.terminalName", { terminal: word(app) })}
                </span>
              </RadioButton>
            </RadioField>
          ))}
        </div>
        <Text slot="description" className={styles.status}>
          {terminalStatus(t, view).join(" ")}
        </Text>
      </RadioGroup>
    </section>
  );
}
