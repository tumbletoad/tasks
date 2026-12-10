// New space and Open folder: one name and one button make a space, its prefix and folder proposed
// from the name and shown, and changed only behind a small "Choose another prefix or folder". Open
// folder offers the spaces found in the folder new spaces go to, and takes a folder that holds a
// space already. The space switcher shows the form with its heading and a way to the other one; the
// first opening gives it its own heading and Back.
import { useEffect, useId, useState, type SyntheticEvent } from "react";
import { Button, Heading } from "react-aria-components";
import { Refused, type FoundSpaces as Found, type MadeSpace } from "../api.ts";
import { FolderField } from "../folder/FolderField.tsx";
import { useT } from "../i18n/intl.tsx";
import { classes } from "./css.ts";
import { useFailure } from "./failure.ts";
import { useFocusOnOpen } from "./focus.ts";
import { anyFound, FoundSpaces } from "./FoundSpaces.tsx";
import { useMachineApi } from "./session.tsx";
import css from "./Setup.module.css";

const styles = classes(css, [
  "actions",
  "error",
  "field",
  "form",
  "input",
  "label",
  "lead",
  "more",
  "note",
  "primary",
  "quiet",
  "refusal",
  "secondary",
  "title",
]);

/** How long the name rests before its proposal is asked for. */
const PROPOSE_MS = 250;

export type SpaceFormMode = "new" | "open";

/** The space switcher's: a heading, and a way to the other form. */
interface InDialog {
  readonly onMode: (mode: SpaceFormMode) => void;
  readonly headingLevel: 2;
}

export function SpaceForm({
  mode,
  onMade,
  dialog,
  found,
}: {
  readonly mode: SpaceFormMode;
  readonly onMade: (space: MadeSpace, opened?: string) => void;
  /** Absent: the first opening, which heads the form itself. */
  readonly dialog?: InDialog;
  /** The spaces found, which Open folder offers: its place asks, and shows the form once known. */
  readonly found?: Found | undefined;
}) {
  return mode === "new" ? (
    <NewSpace onMade={onMade} dialog={dialog} />
  ) : (
    <OpenFolder onMade={onMade} dialog={dialog} found={found} />
  );
}

/**
 * A text field with its label: a native label for its input, which names it without
 * `aria-labelledby` (Firefox's page process crashes when a name is read through a label that way).
 */
function Field({
  label,
  onChange,
  autoFocus = false,
  short = false,
  ...input
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder: string;
  readonly required?: boolean;
  readonly maxLength?: number;
  readonly autoFocus?: boolean;
  /** A few letters long: the field is as wide as they need. */
  readonly short?: boolean;
  readonly "aria-describedby"?: string;
}) {
  const id = useId();
  const field = useFocusOnOpen<HTMLInputElement>(autoFocus);
  return (
    <div className={styles.field} data-short={short || undefined}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <input
        {...input}
        ref={field}
        id={id}
        type="text"
        spellCheck={false}
        className={styles.input}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}

/** The folder of a refusal that found a space where the new one would go, as the person reads it. */
function spaceThere(refused: Refused): string | undefined {
  const folder = refused.data["folder"];
  return refused.data["holds_space"] === true && typeof folder === "string" ? folder : undefined;
}

function NewSpace({
  onMade,
  dialog,
}: {
  readonly onMade: (space: MadeSpace, opened?: string) => void;
  readonly dialog: InDialog | undefined;
}) {
  const t = useT();
  const api = useMachineApi();
  const failure = useFailure();
  const proposalId = useId();
  const [name, setName] = useState("");
  const [proposal, setProposal] = useState<{ prefix: string; folder: string } | undefined>();
  const [more, setMore] = useState(false);
  const [prefix, setPrefix] = useState("");
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  /** The folder the name leads to holds a space already: the way on is to open it. */
  const [taken, setTaken] = useState<string | undefined>();

  useEffect(() => {
    if (name.trim() === "") {
      setProposal(undefined);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      api.proposeSpace(name.trim()).then(
        (found) => {
          if (current) setProposal(found);
        },
        () => undefined,
      );
    }, PROPOSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, name]);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy || name.trim() === "") return;
    setBusy(true);
    setError(undefined);
    setTaken(undefined);
    api
      .createSpace({
        name: name.trim(),
        ...(more && prefix.trim() !== "" ? { prefix: prefix.trim().toUpperCase() } : {}),
        ...(more && folder.trim() !== "" ? { folder: folder.trim() } : {}),
      })
      .then(onMade, (failed: unknown) => {
        const there = failed instanceof Refused ? spaceThere(failed) : undefined;
        setTaken(there);
        setError(
          there === undefined
            ? failure(failed, t("start.failed"))
            : t("start.taken", { folder: there }),
        );
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const openTaken = (there: string) => {
    if (busy) return;
    setBusy(true);
    api
      .openSpace(there)
      .then(
        (made) => {
          onMade(made, there);
        },
        (failed: unknown) => {
          setTaken(undefined);
          setError(failure(failed, t("start.openFailed")));
        },
      )
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <form
      className={styles.form}
      onSubmit={submit}
      aria-busy={busy}
      data-place={dialog === undefined ? "first" : "dialog"}
    >
      {dialog === undefined ? null : (
        <>
          <Heading level={dialog.headingLevel} className={styles.title}>
            {t("start.title")}
          </Heading>
          <p className={styles.lead}>{t("start.lead")}</p>
        </>
      )}
      <Field
        label={t("start.name")}
        value={name}
        onChange={(value) => {
          setName(value);
          setError(undefined);
          setTaken(undefined);
        }}
        required
        maxLength={100}
        autoFocus
        aria-describedby={proposalId}
        placeholder={t("start.namePlaceholder")}
      />
      <p
        id={proposalId}
        className={styles.note}
        data-machine={proposal === undefined ? undefined : ""}
        aria-live="polite"
      >
        {proposal === undefined
          ? t("start.where")
          : t("start.proposal", { prefix: proposal.prefix, folder: proposal.folder })}
      </p>
      {more ? (
        <div className={styles.more} data-part="more">
          <Field
            label={t("start.prefix")}
            value={prefix}
            onChange={(value) => {
              setPrefix(value);
              setError(undefined);
              setTaken(undefined);
            }}
            maxLength={6}
            autoFocus
            short
            placeholder={proposal?.prefix ?? ""}
          />
          <FolderField
            api={api}
            label={t("start.folder")}
            value={folder}
            onChange={(value) => {
              setFolder(value);
              setError(undefined);
              setTaken(undefined);
            }}
            make={false}
            placeholder={proposal?.folder ?? ""}
          />
          <p className={styles.note}>{t("start.moreNote")}</p>
        </div>
      ) : null}
      {error === undefined ? null : (
        <div className={styles.refusal}>
          <p className={styles.error} role="alert" data-machine="">
            {error}
          </p>
          {taken === undefined ? null : (
            <Button
              className={styles.secondary}
              isDisabled={busy}
              onPress={() => {
                openTaken(taken);
              }}
            >
              {t("start.openTaken")}
            </Button>
          )}
        </div>
      )}
      <div className={styles.actions}>
        <Button type="submit" className={styles.primary} isDisabled={busy || name.trim() === ""}>
          {t(busy ? "start.making" : "start.make")}
        </Button>
        {more ? null : (
          <Button
            className={styles.quiet}
            onPress={() => {
              setMore(true);
            }}
          >
            {t("start.change")}
          </Button>
        )}
      </div>
      {dialog === undefined ? null : (
        <Button
          className={styles.quiet}
          onPress={() => {
            dialog.onMode("open");
          }}
        >
          {t("start.openInstead")}
        </Button>
      )}
    </form>
  );
}

function OpenFolder({
  onMade,
  dialog,
  found,
}: {
  readonly onMade: (space: MadeSpace, opened?: string) => void;
  readonly dialog: InDialog | undefined;
  readonly found: Found | undefined;
}) {
  const t = useT();
  const api = useMachineApi();
  const failure = useFailure();
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy || folder.trim() === "") return;
    setBusy(true);
    setError(undefined);
    api
      .openSpace(folder.trim())
      .then(
        (made) => {
          onMade(made, folder.trim());
        },
        (failed: unknown) => {
          setError(failure(failed, t("start.openFailed")));
        },
      )
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <form
      className={styles.form}
      onSubmit={submit}
      aria-busy={busy}
      data-place={dialog === undefined ? "first" : "dialog"}
    >
      {dialog === undefined ? null : (
        <>
          <Heading level={dialog.headingLevel} className={styles.title}>
            {t("start.openTitle")}
          </Heading>
          <p className={styles.lead}>{t("start.openLead")}</p>
        </>
      )}
      <FoundSpaces api={api} found={found} onMade={onMade} busy={busy} onBusy={setBusy} />
      <FolderField
        api={api}
        label={t(anyFound(found) ? "start.elsewhere" : "start.folder")}
        value={folder}
        onChange={setFolder}
        make={false}
        autoFocus
        placeholder={t("start.folderPlaceholder")}
        spaces
      />
      {error === undefined ? null : (
        <p className={styles.error} role="alert" data-machine="">
          {error}
        </p>
      )}
      <div className={styles.actions}>
        <Button type="submit" className={styles.primary} isDisabled={busy || folder.trim() === ""}>
          {t(busy ? "start.opening" : "start.open")}
        </Button>
      </div>
      {dialog === undefined ? null : (
        <Button
          className={styles.quiet}
          onPress={() => {
            dialog.onMode("new");
          }}
        >
          {t("start.newInstead")}
        </Button>
      )}
    </form>
  );
}
