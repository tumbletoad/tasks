// Add source and Link a page, beside New page in a Library on a space on the new storage: what a
// person files by hand where agents file most of it. Each goes through write_page as an agent's
// does, shows in the Library once the feed brings it, and is a step of Undo and Redo: an added
// source is removed, a link is taken off. A source whose key the space holds already is linked here
// instead of made twice, the toast naming it by the title it has, and its Undo takes that link off.
import { useContext, useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import type { Client } from "@ttasks/contracts/generated/client.ts";
import {
  Autocomplete,
  Button,
  Dialog,
  DialogTrigger,
  Input,
  ListBox,
  ListBoxItem,
  Popover,
  SearchField,
  Text,
  useFilter,
} from "react-aria-components";
import { PlusIcon } from "../app/Icons.tsx";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT, type MessageId } from "../i18n/intl.tsx";
import type { Msg } from "../row/model.ts";
import { useLive } from "../store/hooks.ts";
import { enterTakes, pickerStyles } from "../task/PlaceList.tsx";
import css from "./Library.module.css";
import { surfaceMotion } from "../theme/motion.ts";

const styles = classes(css, [
  "newPage",
  "sourceForm",
  "sourceLabel",
  "sourceField",
  "sourceAdd",
  "pickRef",
]);

/** An address typed without its scheme ("example.com/sheet") is a web address. */
const SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

type WriteInput = Omit<Parameters<Client["page"]["write"]>[0], "request_id" | "base">;
type WriteResult = Awaited<ReturnType<Client["page"]["write"]>>;

/** The writes of a Library's sources and links: each a step of Undo, with its toast. */
export function useKnownWrites(on: string, onDone: () => void) {
  const t = useT();
  const { api, live } = useContext(Session);
  const edits = useEdits();
  const say = useToast();
  const write = (
    input: WriteInput,
    said: (value: WriteResult) => Msg | undefined,
    base = false,
  ): Promise<WriteResult> =>
    edits.write(
      (request, sent) =>
        api.client.page.write({
          ...input,
          ...(base && sent !== undefined ? { base: sent } : {}),
          request_id: request,
        }),
      said,
      { undo: true },
    );
  /** What the Library shows now, and a refusal said in `id`'s words. */
  const settled = (id: MessageId, title: string) =>
    [
      onDone,
      (error: unknown) => {
        // A source that moved meanwhile: the Library shows where it lies now.
        onDone();
        if (!live.failed(error)) say(t(id, { title, why: refusalText(error, "") }).trim());
      },
    ] as const;
  return {
    /** A source of this Library removed. */
    remove: (target: string, title: string) =>
      write(
        { action: "trash", target, on },
        () => ({ id: "known.removed", values: { title } }),
        true,
      ).then(...settled("known.removeFailed", title)),
    /** A page or a source that lives elsewhere, linked here. */
    link: (target: string, title: string) =>
      write({ action: "link", on, target }, () => ({ id: "known.linked", values: { title } })).then(
        ...settled("known.linkFailed", title),
      ),
    /** A link removed. */
    unlink: (target: string, title: string) =>
      write({ action: "unlink", on, target }, () => ({
        id: "known.unlinked",
        values: { title },
      })).then(...settled("known.unlinkFailed", title)),
    /**
     * A source filed here, or the source that holds its key linked here, named by the title it
     * has, not the one just typed. A refusal is the caller's: its form keeps what was typed.
     */
    add: (source: { title: string; url?: string; key?: string }) => {
      let held: string | undefined;
      // Filed here while the task that held its key is in the Trash, it moved here: no step yet.
      let moved = false;
      return edits
        .write(
          async (request) => {
            const said = await api.client.page.write({
              action: "create",
              on,
              source: { kind: source.url === undefined ? "doc" : "web", ...source },
              request_id: request,
            });
            if (said.result !== "created") {
              const read = await api.client.page
                .read({ target: said.target })
                .catch(() => undefined);
              held = read?.view === "source" ? read.title : said.target;
              moved =
                read?.view === "source" &&
                (read.owner.kind === "space" ? on === "space" : read.owner.id === on);
            }
            return said;
          },
          (said) =>
            said.result === "created"
              ? { id: "known.added", values: { title: source.title } }
              : { id: "known.linkedExisting", values: { title: held ?? said.target } },
          { undo: () => !moved },
        )
        .then(onDone);
    },
  };
}

/** Add source: a title, its address and its key, the last two when it has them. */
export function AddSource({ on, onDone }: { readonly on: string; readonly onDone: () => void }) {
  const t = useT();
  const { live } = useContext(Session);
  const say = useToast();
  const writes = useKnownWrites(on, onDone);
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  // The form is what the person just asked for: its first field takes the focus once, when it
  // opens, and a Library that updates meanwhile leaves the focus where the person put it.
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);
  if (!open) {
    return (
      <button
        type="button"
        className={styles.newPage}
        data-part="add-source"
        onClick={() => {
          setOpen(true);
        }}
      >
        <PlusIcon />
        {t("known.add")}
      </button>
    );
  }
  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string) => {
      const value = data.get(name);
      return typeof value === "string" ? value.trim() : "";
    };
    const title = text("title");
    if (title === "") return;
    const address = text("url");
    const key = text("key");
    setSending(true);
    writes
      .add({
        title,
        ...(address === "" ? {} : { url: SCHEME.test(address) ? address : `https://${address}` }),
        ...(key === "" ? {} : { key }),
      })
      .then(
        () => {
          setSending(false);
          setOpen(false);
        },
        (error: unknown) => {
          // The fields keep what was typed: a refused key or address is corrected in place.
          setSending(false);
          if (!live.failed(error)) {
            say(t("known.addFailed", { title, why: refusalText(error, "") }).trim());
          }
        },
      );
  };
  return (
    <form
      className={styles.sourceForm}
      data-part="add-source-form"
      aria-label={t("known.add")}
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        setOpen(false);
      }}
    >
      {/* What the fields are for, where the eye meets them first. */}
      <span className={styles.sourceLabel} aria-hidden="true">
        {t("known.sourceLabel")}
      </span>
      <input
        ref={first}
        name="title"
        className={styles.sourceField}
        aria-label={t("known.addTitle")}
        placeholder={t("known.addTitle")}
        maxLength={300}
        required
        readOnly={sending}
        dir="auto"
      />
      <input
        name="url"
        className={styles.sourceField}
        aria-label={t("known.addAddress")}
        placeholder={t("known.addAddress")}
        maxLength={2000}
        inputMode="url"
        readOnly={sending}
      />
      <input
        name="key"
        className={styles.sourceField}
        aria-label={t("known.addKey")}
        placeholder={t("known.addKey")}
        maxLength={512}
        readOnly={sending}
      />
      <button type="submit" className={styles.sourceAdd} aria-disabled={sending || undefined}>
        {t("known.addDo")}
      </button>
    </form>
  );
}

/**
 * Link a page: a page of the space found by its title, linked here where it lives. Not offered:
 * this Library's own pages and those it links to already.
 */
export function LinkPage({
  on,
  owner,
  linked,
  onDone,
}: {
  readonly on: string;
  /** The ID of the node whose Library this is: its own pages are here already. */
  readonly owner: string;
  readonly linked: ReadonlySet<string>;
  readonly onDone: () => void;
}) {
  const t = useT();
  const { pages, nodes, space } = useLive();
  const writes = useKnownWrites(on, onDone);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const { contains } = useFilter({ sensitivity: "base" });
  const items = useMemo(
    () =>
      [...pages.values()]
        .filter((page) => page.owner_id !== owner && !linked.has(page.ref))
        .map((page) => ({
          id: page.ref,
          title: page.title,
          where:
            page.task?.ref ??
            (nodes.get(page.owner_id)?.kind === "space"
              ? (space?.name ?? "")
              : (nodes.get(page.owner_id)?.title ?? "")),
        }))
        .sort((a, b) => a.title.localeCompare(b.title)),
    [pages, nodes, space?.name, owner, linked],
  );
  const take = (key: unknown) => {
    setOpen(false);
    setTyped("");
    const chosen = items.find((item) => item.id === key);
    if (chosen !== undefined) void writes.link(chosen.id, chosen.title);
  };
  return (
    <DialogTrigger
      isOpen={open}
      onOpenChange={(isOpen) => {
        setOpen(isOpen);
        if (!isOpen) setTyped("");
      }}
    >
      <Button className={styles.newPage} data-part="link-page">
        <PlusIcon />
        {t("known.linkPage")}
      </Button>
      <Popover ref={surfaceMotion} className={pickerStyles.popover} placement="bottom start">
        <Dialog className={pickerStyles.dialog} aria-label={t("known.linkPage")}>
          <Autocomplete
            filter={(text, input) => contains(text, input)}
            inputValue={typed}
            onInputChange={setTyped}
          >
            <SearchField aria-label={t("known.linkSearch")} autoFocus>
              <Input
                className={pickerStyles.field}
                placeholder={t("known.linkSearch")}
                onKeyDownCapture={enterTakes(take)}
              />
            </SearchField>
            <ListBox
              className={pickerStyles.list}
              aria-label={t("known.linkPage")}
              items={items}
              renderEmptyState={() => t("known.linkNone")}
              onAction={take}
            >
              {(item) => (
                <ListBoxItem
                  id={item.id}
                  textValue={`${item.title} ${item.id}`}
                  className={pickerStyles.option}
                  data-part="link-choice"
                >
                  <span className={styles.pickRef}>{item.id}</span>
                  <Text slot="label" dir="auto">
                    {item.title}
                  </Text>
                  <Text slot="description" className={pickerStyles.mark} dir="auto">
                    {t("known.on", { where: item.where })}
                  </Text>
                </ListBoxItem>
              )}
            </ListBox>
          </Autocomplete>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}
