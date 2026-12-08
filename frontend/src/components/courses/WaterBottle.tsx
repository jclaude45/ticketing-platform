import type { SVGProps } from 'react';

/** A water bottle, drawn like the other icons (lucide's stroke style): « Ravitaillements » */
export function WaterBottle({ strokeWidth = 2, className, ...props }: SVGProps<SVGSVGElement> & { strokeWidth?: number | string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      {/* cap, neck, shoulders, body, label band */}
      <path d="M10 2h4v2.5h-4z" />
      <path d="M10.5 4.5v1.5L8 8.5V20a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V8.5L13.5 6V4.5" />
      <path d="M8 12h8" />
      <path d="M8 16h8" />
    </svg>
  );
}
