// The product's mark, the gate, drawn in the text's colour from the brand's own measures.
import { gatePath, REGULAR } from "@ttasks/brand/gate";

const VIEW = `${String(-REGULAR.half)} 0 ${String(2 * REGULAR.half)} ${String(REGULAR.foot)}`;
const PATH = gatePath(REGULAR);

export function Gate({ className }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox={VIEW} aria-hidden="true" focusable="false">
      <path d={PATH} fill="currentColor" />
    </svg>
  );
}
