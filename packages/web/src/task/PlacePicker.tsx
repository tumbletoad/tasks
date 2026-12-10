// A place in the tree to choose: a pill that names it (or the caller's own button) and opens the
// list of the live projects, the top level first. `exclude` leaves out a project and everything
// under it: nothing goes inside itself. An archived project takes no new work and is not offered.
import { useMemo, useState, type ReactNode } from "react";
import { Button, DialogTrigger, Popover } from "react-aria-components";
import { areaSlots } from "@ttasks/client/today";
import { isUnder } from "@ttasks/client/store";
import { useT } from "../i18n/intl.tsx";
import { useLive } from "../store/hooks.ts";
import {
  PlaceList,
  pickerStyles as styles,
  treePlaces,
  usePlaceFilter,
  type Place,
} from "./PlaceList.tsx";
import { surfaceMotion } from "../theme/motion.ts";

/** The top level's key in the list. */
const TOP = "top";

export function PlacePicker({
  label,
  value,
  onChange,
  exclude,
  isDisabled = false,
  className,
  name,
  tip,
  children,
}: {
  /** What the place is for, which the pill's name begins with ("Place"). */
  readonly label: string;
  /** The project it names; none: the top level. */
  readonly value: string | undefined;
  readonly onChange: (place: string | undefined) => void;
  readonly exclude?: string;
  readonly isDisabled?: boolean;
  /** The caller's own button: its class and its words, which name it, or `name` when given. */
  readonly className?: string;
  readonly name?: string;
  /** The caller's button's hover text. */
  readonly tip?: string;
  readonly children?: ReactNode;
}) {
  const t = useT();
  const { nodes } = useLive();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const contains = usePlaceFilter(t);
  const items = useMemo((): Place[] => {
    const slots = areaSlots(nodes);
    const live = treePlaces(nodes, slots, t).filter(
      (p) => p.archived !== true && (exclude === undefined || !isUnder(nodes, p.id, exclude)),
    );
    return [{ id: TOP, text: t("place.top"), slot: 0 }, ...live];
  }, [nodes, exclude, t]);
  const shown = items.find((p) => p.id === (value ?? TOP));
  const take = (key: unknown) => {
    setOpen(false);
    setTyped("");
    const chosen = items.find((p) => p.id === key);
    if (chosen !== undefined) onChange(chosen.id === TOP ? undefined : chosen.id);
  };
  return (
    <DialogTrigger
      isOpen={open}
      onOpenChange={(isOpen) => {
        setOpen(isOpen);
        if (!isOpen) setTyped("");
      }}
    >
      {children === undefined ? (
        <Button
          className={styles.pill}
          data-part="in"
          aria-label={t("fact.control", { label, value: shown?.text ?? t("place.top") })}
          isDisabled={isDisabled}
        >
          {shown === undefined || shown.slot === 0 ? null : (
            <span className={`${styles.dot} slot-${String(shown.slot)}`} aria-hidden="true" />
          )}
          <span dir="auto">{shown?.text ?? t("place.top")}</span>
        </Button>
      ) : (
        <Button
          {...(className === undefined ? {} : { className })}
          data-part="in"
          {...(name === undefined ? {} : { "aria-label": name })}
          data-tip={tip}
          isDisabled={isDisabled}
        >
          {children}
        </Button>
      )}
      <Popover ref={surfaceMotion} className={styles.popover} placement="bottom start">
        <PlaceList
          label={t("fact.project")}
          search={t("place.search")}
          empty={t("place.empty")}
          items={items}
          current={value ?? TOP}
          typed={typed}
          onTyped={setTyped}
          filter={(text, input) => contains(text, input)}
          onTake={take}
        />
      </Popover>
    </DialogTrigger>
  );
}
