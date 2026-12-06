// What of an entry's input only the person may give: an agent is not shown it, and a call of an
// agent's that uses it is refused as anything else only the user may do.

/** A top-level input field, or one value of an enum field. */
export interface UserOnlyInput {
  readonly entry: string;
  readonly field: string;
  readonly value?: string;
}

export const USER_ONLY_INPUT: readonly UserOnlyInput[] = [
  { entry: "prefs.manage", field: "action", value: "set" },
  { entry: "prefs.manage", field: "set" },
];

/** The rows on an entry's fields that `audience` is kept from: none for the person. */
export function userOnlyFields(
  entry: string,
  audience: "user" | "agent",
): readonly UserOnlyInput[] {
  return audience === "user" ? [] : USER_ONLY_INPUT.filter((row) => row.entry === entry);
}

/**
 * The row a call's input uses: a listed field it asks something of, or a listed value it gives
 * one. An empty list asks nothing, so it is no use of its field.
 */
export function userOnlyIn(
  entry: string,
  input: Readonly<Record<string, unknown>>,
  audience: "user" | "agent",
): UserOnlyInput | undefined {
  return userOnlyFields(entry, audience).find((row) =>
    row.value === undefined ? asks(input[row.field]) : input[row.field] === row.value,
  );
}

const asks = (value: unknown): boolean =>
  value !== undefined && !(Array.isArray(value) && value.length === 0);
