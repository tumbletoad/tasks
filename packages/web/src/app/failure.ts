import { Refused, SignedOut } from "../api.ts";
import { useAuth } from "./session.tsx";

/** What the service said when it refused, with its next step, or the page's own words. */
export function useFailure(): (error: unknown, fallback: string) => string | undefined {
  const auth = useAuth();
  return (error, fallback) => {
    if (error instanceof SignedOut) {
      auth.signedOut();
      return undefined;
    }
    if (!(error instanceof Refused) || error.said === undefined) return fallback;
    return error.hint === undefined ? error.said : `${error.said} ${error.hint}`;
  };
}
