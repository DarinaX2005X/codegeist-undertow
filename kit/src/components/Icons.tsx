import type { ReactNode } from 'react';

/*
  One icon family: 20 px grid, 1.5 px stroke, round joins, drawn like chart
  symbols (plain geometry, no fills except where a symbol is solid on a chart).
*/
function I({ children, size = 20, label }: { children: ReactNode; size?: number; label?: string }) {
  return (
    <svg
      className="ut-icon"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {children}
    </svg>
  );
}

type P = { size?: number; label?: string };

export const IconCalendar = (p: P) => (
  <I {...p}>
    <rect x="3" y="4.5" width="14" height="12" rx="2" />
    <path d="M3 8.5h14M7 2.75v3.5M13 2.75v3.5" />
  </I>
);
export const IconChevronDown = (p: P) => (
  <I {...p}>
    <path d="M6 8l4 4 4-4" />
  </I>
);
export const IconCheck = (p: P) => (
  <I {...p}>
    <path d="M4.5 10.5l3.5 3.5 7.5-8" />
  </I>
);
export const IconClose = (p: P) => (
  <I {...p}>
    <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />
  </I>
);
/* opens the record in Jira or Confluence (a new place, not a CTA arrow) */
export const IconOpen = (p: P) => (
  <I {...p}>
    <path d="M11.5 3.5h5v5M16.5 3.5L9.5 10.5" />
    <path d="M14.5 11.5v3.25a1.75 1.75 0 0 1-1.75 1.75h-7.5a1.75 1.75 0 0 1-1.75-1.75v-7.5A1.75 1.75 0 0 1 5.25 5.5H8.5" />
  </I>
);
export const IconPage = (p: P) => (
  <I {...p}>
    <path d="M5 2.75h6.5L15.25 6.5v10.75H5Z" />
    <path d="M11.25 2.75V6.75h4M7.75 10h4.75M7.75 13h4.75" />
  </I>
);
/* an epic: a set of stories, drawn as stacked sheets */
export const IconEpic = (p: P) => (
  <I {...p}>
    <rect x="3" y="7" width="11" height="9.5" rx="1.5" />
    <path d="M6 4.25h9.25a1.75 1.75 0 0 1 1.75 1.75v7.75" />
  </I>
);
export const IconBug = (p: P) => (
  <I {...p}>
    <rect x="6" y="6" width="8" height="10.5" rx="4" />
    <path d="M10 9v7.5M6 10.5H3M14 10.5h3M6 14H3.5M14 14h2.5M7.5 6.25L6 4M12.5 6.25L14 4" />
  </I>
);
/* incident: the chart symbol for a wreck danger, a cross in a ring */
export const IconIncident = (p: P) => (
  <I {...p}>
    <circle cx="10" cy="10" r="6.75" />
    <path d="M10 6v8M6 10h8" />
  </I>
);
export const IconReopen = (p: P) => (
  <I {...p}>
    <path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9" />
    <path d="M15.75 3.75v3.5h-3.5" />
  </I>
);
/* feature: a sounding lead on its line */
export const IconFeature = (p: P) => (
  <I {...p}>
    <path d="M10 2.75v6" />
    <path d="M7.25 8.75h5.5l-1 7.5h-3.5Z" />
  </I>
);
export const IconInfo = (p: P) => (
  <I {...p}>
    <circle cx="10" cy="10" r="7" />
    <path d="M10 9v4.75M10 6.4v.1" />
  </I>
);
export const IconAlert = (p: P) => (
  <I {...p}>
    <path d="M10 3.25l7.25 13H2.75Z" />
    <path d="M10 8.25v3.5M10 13.9v.1" />
  </I>
);
export const IconSettings = (p: P) => (
  <I {...p}>
    <path d="M3.5 6h7M14.5 6h2M3.5 14h2M9.5 14h7" />
    <circle cx="12.5" cy="6" r="2" />
    <circle cx="7.5" cy="14" r="2" />
  </I>
);
export const IconUp = (p: P) => (
  <I {...p}>
    <path d="M10 15.5V5M5.5 9.5L10 5l4.5 4.5" />
  </I>
);
export const IconDown = (p: P) => (
  <I {...p}>
    <path d="M10 4.5V15M5.5 10.5L10 15l4.5-4.5" />
  </I>
);
export const IconChat = (p: P) => (
  <I {...p}>
    <path d="M4 4.5h12a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1H9l-3.5 3v-3H4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1Z" />
  </I>
);

export const KIND_ICON = { bug: IconBug, incident: IconIncident, reopened: IconReopen, feature: IconFeature } as const;
