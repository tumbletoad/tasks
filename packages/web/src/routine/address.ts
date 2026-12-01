// A routine's window is over the page a person is in, at the page's own address with
// `?routine=<ref>` (window/address.ts).
import { useAddressWindow, valueOf, withWindow, type AddressWindow } from "../window/address.ts";

export const routineOf = (search: Record<string, unknown>): string | undefined =>
  valueOf(search, "routine");

export const withRoutine = (href: string, ref: string | undefined): string =>
  withWindow(href, "routine", ref);

export const useRoutineWindow = (): AddressWindow => useAddressWindow("routine");
