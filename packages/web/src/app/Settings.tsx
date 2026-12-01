// Settings: how TTasks behaves for the person on this machine, in a window over the view, its
// sections listed on the left and one shown at a time. Every control changes something at once and
// can go back to its default; the list says once that all of it is kept for this machine, the same
// in every space and browser here. Only what works is here. The agent apps are the one exception:
// switches that change other apps' settings wait for Apply. Each section says where what it holds
// lives: this machine's file, or the space. Updates says which version runs, whether a newer one
// is out, and updates to it, or plainly that this copy does not update itself.
import { useParams } from "@tanstack/react-router";
import {
  useCallback,
  useContext,
  useEffect,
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
import { useKeyLabel } from "../keys/labels.ts";
import { isThemeChoice, THEME_CHOICES, type ThemeChoice } from "../theme/preference.ts";
import type { ThemeName } from "../theme/tokens.ts";
import { WindowFrame, WindowOverlay } from "../window/Window.tsx";
import { AgentApps } from "./AgentApps.tsx";
import { EffortLevels } from "./EffortLevels.tsx";
import { useToast } from "./frame.ts";
import { SectionIcon } from "./Icons.tsx";
import { useMachine } from "./machine.ts";
import { Turns } from "./turns.ts";
import { Phones } from "./Phones.tsx";
import { Updates } from "./Updates.tsx";
import css from "./Settings.module.css";
import { classes } from "./css.ts";
import { SECTIONS, SettingsLink, useSettings, type Section } from "./settings-address.tsx";

const styles = classes(css, [
  "button",
  "card",
  "description",
  "dot",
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
  "sample",
  "screen",
  "section",
  "sections",
  "settings",
  "status",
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

const NAMES: Readonly<Record<Section, MessageId>> = {
  appearance: "settings.appearance",
  keyboard: "settings.keyboard",
  apps: "apps.title",
  terminal: "settings.terminal",
  updates: "updates.title",
  phones: "phones.title",
  levels: "levels.heading",
  files: "files.heading",
};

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

/** Settings over the view, at `section`; none shows the first, and on a phone the list. */
export function SettingsWindow({ section }: { readonly section: Section | "" }) {
  const t = useT();
  const settings = useSettings();
  const shown = section === "" ? SECTIONS[0] : section;
  return (
    <WindowOverlay label={t("nav.settings")} onClose={settings.close}>
      <WindowFrame
        path={<span>{t("nav.settings")}</span>}
        back={{
          label: t("nav.settings"),
          go: () => {
            settings.open("");
          },
        }}
        onClose={settings.close}
        heading={t(NAMES[shown])}
        title={null}
        id={shown}
        nav={<Sections shown={shown} />}
        listing={section === ""}
        main={
          <div className={styles.settings} data-part={`settings-${shown}`}>
            {MACHINE.has(shown) ? <p className={styles.where}>{t("settings.where")}</p> : null}
            {VIEWS[shown]()}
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
              <span>{t(NAMES[section])}</span>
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
  return (
    <section className={styles.section}>
      <RadioGroup
        className={styles.group}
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
    </section>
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
  return (
    <section className={styles.section}>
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
      <Button className={styles.button} onPress={sheet.open}>
        {t("settings.showKeys")}
      </Button>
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

  if (view === undefined || view === null || api === undefined) return null;
  const options = ["auto", ...view.installed];
  // A terminal machine.toml names that is not found here stays visible, chosen.
  if (!options.includes(view.chosen)) options.push(view.chosen);
  return (
    <section className={styles.section}>
      <RadioGroup
        className={styles.group}
        value={choosing ?? view.chosen}
        onChange={(app) => {
          setChoosing(app);
          chosen.current += 1;
          const turn = turns.take(() => api.terminal(app));
          turn.answer
            .then(
              (next) => {
                if (next === undefined) return;
                chosen.current += 1;
                setView(next);
              },
              (error: unknown) => {
                say(t(failure(error)));
                // The terminals found may have changed since the page read them.
                read();
              },
            )
            .finally(() => {
              if (turn.newest()) setChoosing(undefined);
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
