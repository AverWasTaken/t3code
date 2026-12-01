import type { SVGProps } from "react";

// Peeps build: replaces upstream's T3 wordmark with the Peeps placeholder blob. The export
// name stays the same so upstream's imports keep working (peeps/brand/brand.ts copies it in).
export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-label="Peeps">
      <path
        d="M52 8C74 8 92 26 92 50C92 76 72 92 48 92C24 92 8 76 8 54C8 30 28 8 52 8Z"
        fill="currentColor"
      />
    </svg>
  );
}
