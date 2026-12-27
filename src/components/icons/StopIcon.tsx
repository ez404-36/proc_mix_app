import type { ReactElement } from "react";

/**
 * Square "Stop" icon for aborting an in-progress agent generation — drawn
 * with `currentColor` so the surrounding button controls the hue. Inline SVG
 * keeps it dependency-free and matches the icon convention.
 */
export function StopIcon(): ReactElement {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor" />
    </svg>
  );
}
