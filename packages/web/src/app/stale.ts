// What a page whose build the service no longer runs offers. A browser tab reloads and gets the
// service's new page. The window shows only a page of its own build, so a reload there would end at
// its status page: it starts again as the installed version instead (apps/desktop).
import { desktop } from "../desktop.ts";
import type { Translate } from "../i18n/intl.tsx";

export interface StaleWay {
  readonly said: string;
  readonly action: string;
  readonly run: () => void;
}

export function staleWay(t: Translate): StaleWay {
  const window = desktop;
  return window === undefined
    ? {
        said: t("app.updated"),
        action: t("app.reload"),
        run: () => {
          location.reload();
        },
      }
    : {
        said: t("app.windowUpdated"),
        action: t("app.startAgain"),
        run: () => {
          window.restart();
        },
      };
}
