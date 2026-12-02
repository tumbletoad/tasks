// Add source and Link a page, beside New page in a Library on a space on the new storage: what a
// person files by hand where agents file most of it. Each goes through write_page as an agent's
// does, shows in the Library once the feed brings it, and its toast's Undo takes it back: an added
// source is removed, a link is removed. A source whose key the space holds already is linked here
// instead of made twice, the toast naming it by the title it has, and its Undo removes that link.
// A source's removal is a step of Undo and Redo, as a page's Trash is.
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

/** The writes of a Library's sources and links, each with its toast and its Undo. */
export function useKnownWrites(on: string, onDone: () => void) {
  const t = useT();
  const { api, live } = useContext(Session);
  const edits = useEdits();
  const say = useToast();
  const failed = (id: MessageId, title: string) => (error: unknown) => {
    if (live.failed(error)) return;
    say(t(id, { title, why: refusalText(error, "") }).trim());
  };
  /** `based`: held to what the screen shows, as a source's removal and its way back are. */
  const write = (input: WriteInput, based = false) =>
    edits.write(
      (request, base) =>
        api.client.page.write({
          ...input,
          ...(based && base !== undefined ? { base } : {}),
          request_id: request,
        }),
      () => undefined,
    );
  const link = (target: string, remove: boolean) =>
    write({ action: remove ? "unlink" : "link", on, target });
  /**
   * Its toast, with an Undo that runs `back` and says `refused` when that is refused, unless the
   * write changed nothing.
   */
  const offer = (
    said: { readonly result?: unknown },
    text: string,
    back: () => Promise<unknown>,
    refused: MessageId,
    title: string,
  ) => {
    onDone();
    if (said.result === "no_change") return;
    say(text, {
      label: { id: "toast.undo" },
      run: () => {
        back().then(onDone, failed(refused, title));
      },
    });
  };
  return {
    /** A page or a source that lives elsewhere, linked here. */
    link: (target: string, title: string) =>
      link(target, false).then(
        (said) => {
          const back = () => link(target, true);
          offer(said, t("known.linked", { title }), back, "known.unlinkFailed", title);
        },
        failed("known.linkFailed", title),
      ),
    /** A link removed; its Undo links it again. */
    unlink: (target: string, title: string) =>
      link(target, true).then(
        (said) => {
          const back = () => link(target, false);
          offer(said, t("known.unlinked", { title }), back, "known.relinkFailed", title);
        },
        failed("known.unlinkFailed", title),
      ),
    /** A source filed here, or the source that holds its key linked here. */
    add: (source: { title: string; url?: string; key?: string }) =>
      write({
        action: "create",
        on,
        source: { kind: source.url === undefined ? "doc" : "web", ...source },
      }).then(async (said) => {
        const ref = "target" in said ? said.target : "";
        if (said.result === "created") {
          const back = () => write({ action: "trash", target: ref, on }, true);
          offer(
            said,
            t("known.added", { title: source.title }),
            back,
            "known.removeFailed",
            source.title,
          );
          return;
        }
        // The space's source with that key, by the title it has, not the one just typed.
        const read = await api.client.page.read({ target: ref }).catch(() => undefined);
        const title = read?.view === "source" ? read.title : ref;
        offer(
          said,
          t("known.linkedExisting", { title }),
          () => link(ref, true),
          "known.unlinkFailed",
          title,
        );
      }),
    /** A source of this Library removed: a step of Undo, whose toast offers it. */
    remove: (target: string, title: string) =>
      edits
        .write(
          (request, base) =>
            api.client.page.write({
              action: "trash",
              target,
              on,
              ...(base === undefined ? {} : { base }),
              request_id: request,
            }),
          () => ({ id: "known.removed", values: { title } }),
          { undo: true },
        )
        .then(onDone, (error: unknown) => {
          // A source that moved meanwhile: the Library shows where it lies now.
          onDone();
          failed("known.removeFailed", title)(error);
        }),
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
