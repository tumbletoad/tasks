// Settings > About: the version of each part of TTasks that runs here (the service, this page,
// this window or a browser tab, the Agent Monitor), the platform, updates, where the program, the
// data and the backups are, and the licence, privacy and website. After an update the service runs
// another build than this page: About names it and offers what the page's bar offers. The section
// shows once the service answered, whole, so nothing moves when an answer comes late.
import { WEBSITE } from "@ttasks/brand";
import type { AboutView } from "@ttasks/contracts/about";
import { Fragment, useCallback, useEffect, useState } from "react";
import { Button } from "react-aria-components";
import { StaleBuild } from "../api.ts";
import { desktop } from "../desktop.ts";
import { useT } from "../i18n/intl.tsx";
import { pageBuild } from "../served.ts";
import {
  detailsText,
  versionFacts,
  type Fact,
  type ServiceSaid,
  type WindowBuild,
} from "./about.ts";
import { classes } from "./css.ts";
import { useToast } from "./frame.ts";
import { useMachine } from "./machine.ts";
import css from "./Settings.module.css";
import { staleWay } from "./stale.ts";
import { Updates } from "./Updates.tsx";
import { useUpdates } from "./updates.ts";

const styles = classes(css, [
  "button",
  "description",
  "facts",
  "label",
  "path",
  "section",
  "setting",
  "status",
]);

type Answer = Exclude<ServiceSaid, AboutView> | AboutView;

/** This window's build, or a browser tab's word. */
const windowBuild = (): WindowBuild => (desktop === undefined ? "browser" : desktop.build);

function Facts({ facts, path }: { readonly facts: readonly Fact[]; readonly path?: boolean }) {
  return (
    <dl className={styles.facts}>
      {facts.map((fact) => (
        <Fragment key={fact.name}>
          <dt>{fact.name}</dt>
          <dd
            className={path === true ? styles.path : undefined}
            {...(fact.machine === true ? { "data-machine": "", dir: "ltr" } : {})}
          >
            {fact.value}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** A link the service gave; its words alone while the service has not answered. */
function Link({
  href,
  children,
}: {
  readonly href: string | undefined;
  readonly children: string;
}) {
  return href === undefined ? (
    children
  ) : (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

export function About() {
  const t = useT();
  const say = useToast();
  const { api } = useMachine();
  const updates = useUpdates(api);
  const [answer, setAnswer] = useState<Answer | undefined>(undefined);

  const read = useCallback(() => {
    if (api === undefined) return;
    api.about().then(setAnswer, (error: unknown) => {
      setAnswer(error instanceof StaleBuild ? { stale: error.service } : "unreachable");
    });
  }, [api]);
  useEffect(read, [read]);
  // An update that ended while About was open: the service's answer names its new build.
  const { replaced } = updates;
  useEffect(() => {
    if (replaced) read();
  }, [replaced, read]);

  if (answer === undefined) return null;
  const stale = typeof answer === "object" && "stale" in answer;
  const view = typeof answer === "object" && !("stale" in answer) ? answer : undefined;
  const versions = versionFacts(t, { service: answer, page: pageBuild(), window: windowBuild() });
  const way = staleWay(t);
  const installed = updates.view?.installed ?? null;
  const running = updates.view?.running ?? "";

  const copy = () => {
    navigator.clipboard.writeText(detailsText(versions)).then(
      () => {
        say(t("about.copied"));
      },
      () => {
        say(t("about.copyFailed"));
      },
    );
  };

  return (
    <section className={styles.section} data-part="about">
      <div className={styles.setting} data-setting="versions">
        <span className={styles.label}>{t("about.versions")}</span>
        <Facts facts={versions} />
        {stale ? (
          <>
            <p className={styles.status} role="status" data-part="stale">
              {way.said}
            </p>
            <Button className={styles.button} data-primary="" onPress={way.run}>
              {way.action}
            </Button>
          </>
        ) : view === undefined ? (
          <>
            <p className={styles.status} role="status">
              {t("updates.unreachable")}
            </p>
            <Button className={styles.button} onPress={read}>
              {t("about.again")}
            </Button>
          </>
        ) : installed !== null && installed !== running ? (
          <p className={styles.status} role="status" data-part="installed">
            {t("app.installed", { version: installed, running })}
          </p>
        ) : null}
        <Button className={styles.button} onPress={copy}>
          {t("about.copy")}
        </Button>
      </div>
      {stale ? null : <Updates />}
      {view === undefined ? null : (
        <div className={styles.setting} data-setting="places" tabIndex={-1}>
          <span className={styles.label}>{t("about.places")}</span>
          <Facts
            path
            facts={[
              { name: t("about.program"), value: view.places.program, machine: true },
              { name: t("about.data"), value: view.places.data, machine: true },
              { name: t("about.backups"), value: view.places.backups, machine: true },
            ]}
          />
        </div>
      )}
      <div className={styles.setting} data-setting="terms" tabIndex={-1}>
        <span className={styles.label}>{t("about.terms")}</span>
        <dl className={styles.facts}>
          <dt>{t("about.licence")}</dt>
          <dd>
            <Link href={view?.links.licence}>{t("about.licenceName")}</Link>
          </dd>
          <dt>{t("about.privacy")}</dt>
          <dd>{t("about.privacyNote")}</dd>
          <dt>{t("about.website")}</dt>
          <dd>
            <Link href={view?.links.website}>{WEBSITE}</Link>
          </dd>
        </dl>
        <p className={styles.description}>{t("about.notices")}</p>
      </div>
    </section>
  );
}
