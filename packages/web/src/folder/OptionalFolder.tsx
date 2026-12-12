// A new project's folder, for the person who wants one: a quiet button until it is asked for, then
// the chooser and what it knows of the folder. A project needs no folder, so its browser does not
// fill the window before that. A folder kept from before shows at once, the focus left where it is.
import { useState } from "react";
import { Button } from "react-aria-components";
import type { Api } from "../api.ts";
import { classes } from "../app/css.ts";
import setup from "../app/Setup.module.css";
import { useT } from "../i18n/intl.tsx";
import { FolderFacts } from "./FolderDialog.tsx";
import { FolderField, type FolderLook } from "./FolderField.tsx";

const sheet = classes(setup, ["quiet"]);

export function OptionalFolder({
  api,
  value,
  look,
  onChange,
  onLook,
  isDisabled = false,
}: {
  readonly api: Pick<Api, "folders" | "makeFolder">;
  readonly value: string;
  readonly look: FolderLook | undefined;
  readonly onChange: (value: string) => void;
  readonly onLook: (look: FolderLook) => void;
  readonly isDisabled?: boolean;
}) {
  const t = useT();
  const [shown, setShown] = useState(value !== "");
  if (!shown) {
    return (
      <Button
        className={sheet.quiet}
        data-part="choose-folder"
        isDisabled={isDisabled}
        onPress={() => {
          setShown(true);
        }}
      >
        {t("folder.chooseOptional")}
      </Button>
    );
  }
  return (
    <>
      <FolderField
        api={api}
        label={t("folder.label")}
        value={value}
        onChange={onChange}
        onLook={onLook}
        autoFocus={value === ""}
      />
      <FolderFacts look={look} text={value} />
    </>
  );
}
