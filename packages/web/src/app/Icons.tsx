// The shell's icons: one set on a 24-unit grid with a 1.6 stroke, round caps and no
// fill, inheriting the text colour. Drawn for this page from plain shapes. Every icon is
// decorative: the control that holds it has its name from the message catalogue.
import type { ReactNode } from "react";
import type { View } from "@ttasks/client/today";
import type { Section } from "./settings-address.tsx";

export function Icon({ children }: { readonly children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const VIEW_SHAPES: Readonly<Record<View, ReactNode>> = {
  // Sun: a disc and eight short rays.
  today: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
    </>
  ),
  // Tray: an open box with a dip in its rim.
  inbox: (
    <>
      <path d="M4 13 6.5 5.5h11L20 13" />
      <path d="M4 13v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5h-4.5l-1 2h-5l-1-2Z" />
    </>
  ),
  // List: three lines with their points.
  open: (
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
    </>
  ),
  // Every row: a box of three rows.
  all: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M4 9.33h16M4 14.67h16" />
    </>
  ),
  // A spark: a four-pointed star.
  new: (
    <path d="M12 3.5c.8 4.6 3.9 7.7 8.5 8.5-4.6.8-7.7 3.9-8.5 8.5-.8-4.6-3.9-7.7-8.5-8.5 4.6-.8 7.7-3.9 8.5-8.5Z" />
  ),
  // Hourglass.
  blocked: (
    <>
      <path d="M6 3h12M6 21h12" />
      <path d="M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9" />
    </>
  ),
  // Eye.
  review: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  // Layers: three stacked sheets.
  backlog: (
    <>
      <path d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8Z" />
      <path d="m3.5 12 8.5 4.5 8.5-4.5M3.5 16 12 20.5l8.5-4.5" />
    </>
  ),
  // A loop: work that comes back, as a routine's box shows it.
  routines: (
    <path d="M19 12a7 7 0 0 1-12 4.9M5 12a7 7 0 0 1 12-4.9M17 3.5v3.6h-3.6M7 20.5v-3.6h3.6" />
  ),
  // Check in a circle.
  completed: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.5 12.2 2.4 2.4 4.6-4.9" />
    </>
  ),
  // Terminal: a prompt and a cursor line.
  agents: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="m7 10 3 2.5L7 15M12.5 15H17" />
    </>
  ),
  // A pulse: what happened, as it happened.
  activity: <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />,
  // Book: two pages open from the spine.
  library: (
    <>
      <path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5c-3.5-.5-6.5 0-8.5 1.5Z" />
      <path d="M12 6.5v13" />
    </>
  ),
  // Bin: a lid with its handle and a tapered can.
  trash: (
    <>
      <path d="M4 6.5h16M9.5 6.5V4.5h5v2" />
      <path d="m6 6.5 1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 10.5v6M14 10.5v6" />
    </>
  ),
};

export const ViewIcon = ({ view }: { readonly view: View }) => <Icon>{VIEW_SHAPES[view]}</Icon>;

const SECTION_SHAPES: Readonly<Record<Section, ReactNode>> = {
  // A disc, half of it drawn: light and dark.
  appearance: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4a8 8 0 0 1 0 16Z" />
    </>
  ),
  // A key board: a frame, a row of keys and a space bar.
  keyboard: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8" />
    </>
  ),
  // Four tiles.
  apps: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </>
  ),
  // A prompt in a window.
  terminal: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m7 10 2.5 2L7 14M12 15h4" />
    </>
  ),
  // A phone.
  phones: (
    <>
      <rect x="7" y="3" width="10" height="18" rx="2" />
      <path d="M11 17.5h2" />
    </>
  ),
  // Three bars, smallest first.
  levels: <path d="M6 19v-4M12 19v-8M18 19V5" />,
  // A page with a folded corner.
  files: (
    <>
      <path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7Z" />
      <path d="M14 3v4h4M9 12h6M9 16h4" />
    </>
  ),
  // A box with a lid: what is kept.
  backups: (
    <>
      <rect x="4" y="5" width="16" height="4" rx="1" />
      <path d="M5.5 9v9a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9M10 13h4" />
    </>
  ),
  // An i in a ring.
  about: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
};

export const SectionIcon = ({ section }: { readonly section: Section }) => (
  <Icon>{SECTION_SHAPES[section]}</Icon>
);

/** Sliders: Settings. */
export const SettingsIcon = () => (
  <Icon>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </Icon>
);

/** A dial with its needle well up: how much of a plan is used. */
export const UsageIcon = () => (
  <Icon>
    <path d="M6.3 18.7a8 8 0 1 1 11.4 0" />
    <path d="m12 13 3.5-3.5" />
  </Icon>
);

export const ChevronIcon = () => (
  <Icon>
    <path d="m7 10 5 5 5-5" />
  </Icon>
);

/** An arrow to the left: back to the step before. */
export const BackIcon = () => (
  <Icon>
    <path d="M19 12H5M11 18l-6-6 6-6" />
  </Icon>
);

export const PlusIcon = () => (
  <Icon>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

/** An arrow that turns toward its end: put somewhere else. */
export const MoveIcon = () => (
  <Icon>
    <path d="M5 19v-8a3 3 0 0 1 3-3h11" />
    <path d="m15 4 4 4-4 4" />
  </Icon>
);

/** A box under its lid: put away. */
export const ArchiveIcon = () => (
  <Icon>
    <rect x="3.5" y="4.5" width="17" height="4.5" rx="1" />
    <path d="M5 9v9a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V9M10 13h4" />
  </Icon>
);

/** An arrow turning back on itself: put back as it came. */
export const RestoreIcon = () => (
  <Icon>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
    <path d="M4.5 4v4h4" />
  </Icon>
);

/** A lens: search. */
export const SearchIcon = () => (
  <Icon>
    <circle cx="10.5" cy="10.5" r="5.5" />
    <path d="m15 15 4.5 4.5" />
  </Icon>
);

/** A small cross: take a shortcut back into the text. */
export const CrossIcon = () => (
  <Icon>
    <path d="m8 8 8 8M16 8l-8 8" />
  </Icon>
);

export const UpIcon = () => (
  <Icon>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Icon>
);

export const DownIcon = () => (
  <Icon>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </Icon>
);

/** Three dots: more actions. */
export const MoreIcon = () => (
  <Icon>
    <path d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth="2.6" />
  </Icon>
);

/** A window with a column at its start: the side menu. */
export const SideMenuIcon = () => (
  <Icon>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
    <path d="M9.5 4.5v15" />
  </Icon>
);

/** A window with a column at its end: the side panel. */
export const PanelIcon = () => (
  <Icon>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
    <path d="M14.5 4.5v15" />
  </Icon>
);

/** A window with a column at its end and an arrow out of it: into the main view. */
export const MainViewIcon = () => (
  <Icon>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
    <path d="M14.5 4.5v15M11 12H6.5M8.5 9.5 6 12l2.5 2.5" />
  </Icon>
);

/** A window standing free, its bar across the top. */
export const WindowIcon = () => (
  <Icon>
    <rect x="4.5" y="5.5" width="15" height="13" rx="2" />
    <path d="M4.5 9h15" />
  </Icon>
);

/** Two corners pulled outward: the panel takes the main view's place. */
export const WideIcon = () => (
  <Icon>
    <path d="M14 4.5h5.5V10M10 19.5H4.5V14M19.5 4.5l-6 6M4.5 19.5l6-6" />
  </Icon>
);

/** Two corners pushed inward: the panel goes back beside the list. */
export const NarrowIcon = () => (
  <Icon>
    <path d="M19.5 4.5l-6 6M13.5 5.5v5h5M4.5 19.5l6-6M10.5 18.5v-5h-5" />
  </Icon>
);

export const PreviousIcon = () => (
  <Icon>
    <path d="m14.5 6-6 6 6 6" />
  </Icon>
);

export const NextIcon = () => (
  <Icon>
    <path d="m9.5 6 6 6-6 6" />
  </Icon>
);

export const CheckIcon = () => (
  <Icon>
    <path d="m5.5 12.5 4.2 4.2 8.8-9.4" />
  </Icon>
);

/** A sheet with a folded corner: a file. */
export const FileIcon = () => (
  <Icon>
    <path d="M14 3.5H7a1.5 1.5 0 0 0-1.5 1.5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8Z" />
    <path d="M14 3.5V8h4.5" />
  </Icon>
);

/** An arrow down onto a tray: save the file. */
export const SaveIcon = () => (
  <Icon>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" />
    <path d="M5 17v1.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V17" />
  </Icon>
);
