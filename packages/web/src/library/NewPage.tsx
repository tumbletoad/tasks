// New page, beside a Library's pages: a title is all it asks. Enter makes the page and opens it
// with the pen in its body (inside the side panel, as a tab beside); Escape lets go. No dialog:
// the field stands where the button was.
import { useRouter } from "@tanstack/react-router";
import { useContext, useState } from "react";
import { PlusIcon } from "../app/Icons.tsx";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT } from "../i18n/intl.tsx";
import css from "./Library.module.css";
import { fromHere } from "./parts.tsx";
import { usePanelOpen } from "../panel/context.ts";
import { keepNewTitle, readNewTitle } from "../unsent.ts";
import { useLibraryWrites } from "./writes.ts";

const styles = classes(css, ["newPage", "firstPage", "newTitle"]);
const TITLE_MAX = 300;

export function NewPage({
  on,
  from,
  label,
  first = false,
}: {
  /** The button's words, when not "New page". */
  readonly label?: string;
  /** The first action of an empty Library: a button of its own, not a quiet link. */
  readonly first?: boolean;
  /** Where the page goes: a project's or an area's ID, or "space". */
  readonly on: string;
  /** The name of where the person is: the new page's way back. */
  readonly from: string;
}) {
  const t = useT();
  const say = useToast();
  // A card can stand where no router is (a list's tests): then the page is made and not opened.
  const router = useRouter({ warn: false }) as ReturnType<typeof useRouter> | null;
  const { live } = useContext(Session);
  const writes = useLibraryWrites();
  const inPanel = usePanelOpen();
  const space = live.spaceId ?? "";
  // A title typed before the field went comes back, its field open but not taking focus.
  const [kept] = useState(() => readNewTitle(space, "page", on));
  const [open, setOpen] = useState<"asked" | "kept" | false>(kept === undefined ? false : "kept");
  const [sending, setSending] = useState(false);
  const close = () => {
    keepNewTitle(space, "page", on, undefined);
    setOpen(false);
  };
  if (!open) {
    return (
      <button
        type="button"
        className={first ? styles.firstPage : styles.newPage}
        data-part="new-page"
        onClick={() => {
          setOpen("asked");
        }}
      >
        <PlusIcon />
        {label ?? t("library.newPage")}
      </button>
    );
  }
  return (
    <input
      ref={(field) => {
        // The field is what the person just asked for.
        if (open === "asked") field?.focus();
      }}
      defaultValue={open === "kept" ? kept : undefined}
      className={styles.newTitle}
      data-part="new-page-title"
      aria-label={t("library.newTitle")}
      placeholder={t("library.newTitle")}
      maxLength={TITLE_MAX}
      readOnly={sending}
      dir="auto"
      onChange={(event) => {
        keepNewTitle(space, "page", on, event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          close();
          return;
        }
        if (event.key !== "Enter") return;
        event.preventDefault();
        const title = event.currentTarget.value.trim();
        if (title === "" || sending) return;
        setSending(true);
        const back = fromHere(from);
        writes.create(on, title).then(
          (ref) => {
            setSending(false);
            close();
            if (ref === "" || inPanel({ kind: "page", ref, title, pen: true })) return;
            void router?.navigate({
              to: "/s/$space/page/$ref",
              params: { space: live.spaceId ?? "", ref },
              state: { from: back, pen: "body" },
            });
          },
          (error: unknown) => {
            setSending(false);
            if (!live.failed(error)) say(refusalText(error, t("page.notMade")));
          },
        );
      }}
    />
  );
}
