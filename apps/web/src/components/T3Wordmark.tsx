import type { SVGProps } from "react";

import { Z0_BRAND, Z0_HEADER_WORDMARK, Z0_WORDMARK } from "@t3tools/z0-brand";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox={Z0_WORDMARK.viewBox} xmlns="http://www.w3.org/2000/svg">
      <path d={Z0_WORDMARK.path} fill="currentColor" fillRule={Z0_WORDMARK.fillRule} />
    </svg>
  );
}

/** Full `elements` lockup: letters follow `currentColor`, the three orbit dots are a dimmed tint of it. */
export function T3HeaderWordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={Z0_BRAND.name}
      {...props}
      viewBox={Z0_HEADER_WORDMARK.viewBox}
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d={Z0_HEADER_WORDMARK.textPath}
        fill="currentColor"
        fillRule={Z0_HEADER_WORDMARK.fillRule}
      />
      {Z0_HEADER_WORDMARK.dots.map((dot) => (
        <circle
          key={dot.cx}
          cx={dot.cx}
          cy={dot.cy}
          r={dot.r}
          fill="currentColor"
          fillOpacity={0.6}
        />
      ))}
    </svg>
  );
}
