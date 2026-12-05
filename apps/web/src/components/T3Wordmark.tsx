import type { SVGProps } from "react";

import { Z0_WORDMARK } from "@t3tools/z0-brand";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox={Z0_WORDMARK.viewBox} xmlns="http://www.w3.org/2000/svg">
      <path d={Z0_WORDMARK.path} fill="currentColor" fillRule={Z0_WORDMARK.fillRule} />
    </svg>
  );
}
