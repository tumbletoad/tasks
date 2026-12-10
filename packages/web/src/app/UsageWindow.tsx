// Plan usage at a glance, over whatever page the person is on: page state, not an address, so a
// reload does not bring it back and Back goes through the places of the space as always. Its name
// stands in the header, as Settings' does; with no parts, the heading under it is for focus only.
import { useT } from "../i18n/intl.tsx";
import { PlanUsage } from "../views/Computer.tsx";
import { WindowFrame, WindowOverlay } from "../window/Window.tsx";

export function UsageWindow({ onClose }: { readonly onClose: () => void }) {
  const t = useT();
  return (
    <WindowOverlay label={t("computer.usage")} id="usage" onClose={onClose} fit>
      <WindowFrame
        id="usage"
        path={<span>{t("computer.usage")}</span>}
        onClose={onClose}
        heading={<span className="visually-hidden">{t("computer.usage")}</span>}
        title={null}
        main={<PlanUsage />}
      />
    </WindowOverlay>
  );
}
