// Plan usage at a glance, over whatever page the person is on: page state, not an address, so a
// reload does not bring it back and Back goes through the places of the space as always.
import { useT } from "../i18n/intl.tsx";
import { PlanUsage } from "../views/Computer.tsx";
import { WindowFrame, WindowOverlay } from "../window/Window.tsx";

export function UsageWindow({ onClose }: { readonly onClose: () => void }) {
  const t = useT();
  return (
    <WindowOverlay label={t("computer.usage")} id="usage" onClose={onClose} fit>
      <WindowFrame
        id="usage"
        path={null}
        onClose={onClose}
        heading={t("computer.usage")}
        title={null}
        main={<PlanUsage />}
      />
    </WindowOverlay>
  );
}
