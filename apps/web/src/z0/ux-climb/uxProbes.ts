export interface HitTargetFailure {
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export interface HitTargetAuditResult {
  readonly total: number;
  readonly passing: number;
  readonly failures: ReadonlyArray<HitTargetFailure>;
}

export interface OverlapPair {
  readonly first: string;
  readonly second: string;
}

export interface ContrastFailure {
  readonly text: string;
  readonly ratio: number;
  readonly foreground: string;
  readonly background: string;
}

export interface ContrastAuditResult {
  readonly checked: number;
  readonly passing: number;
  readonly minRatio: number;
  readonly failures: ReadonlyArray<ContrastFailure>;
}

export interface A29CycleResult {
  readonly baselineNodes: number;
  readonly afterNodes: number;
  readonly domDelta: number;
  readonly latencyP95Ms: number;
  readonly frameBudgetP99Ms: number;
}

function describeElement(el: Element): string {
  const aria = el.getAttribute("aria-label")?.trim();
  const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 48);
  const tag = el.tagName.toLowerCase();
  return aria || text || el.getAttribute("data-testid") || tag;
}

function isVisibleElement(el: HTMLElement): boolean {
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/** Verifies every visible interactive control meets the 44x44 CSS pixel target minimum. */
export function auditHitTargets(root: HTMLElement, minPx = 44): HitTargetAuditResult {
  const controls = root.querySelectorAll<HTMLElement>(
    "button, a[href], [role='button'], input:not([type='hidden']), select, textarea",
  );
  const failures: HitTargetFailure[] = [];
  let total = 0;
  let passing = 0;

  for (const control of controls) {
    if (!isVisibleElement(control)) continue;
    const rect = control.getBoundingClientRect();
    total += 1;
    // Allow subpixel layout rounding within 0.5px of target floor.
    if (rect.width + 0.5 >= minPx && rect.height + 0.5 >= minPx) {
      passing += 1;
    } else {
      failures.push({
        label: describeElement(control),
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
      });
    }
  }

  return { total, passing, failures };
}

/** Checks that visible sibling/peer interactive controls never intersect each other's hit boxes. */
export function auditZeroOverlap(root: HTMLElement): ReadonlyArray<OverlapPair> {
  const controls = [
    ...root.querySelectorAll<HTMLElement>("button, a[href], [role='button']"),
  ].filter(isVisibleElement);
  const pairs: OverlapPair[] = [];

  for (let i = 0; i < controls.length; i += 1) {
    const a = controls[i]!;
    const ra = a.getBoundingClientRect();
    for (let j = i + 1; j < controls.length; j += 1) {
      const b = controls[j]!;
      if (a.contains(b) || b.contains(a)) continue;
      const rb = b.getBoundingClientRect();
      const intersectX = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const intersectY = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (intersectX > 1 && intersectY > 1) {
        pairs.push({ first: describeElement(a), second: describeElement(b) });
      }
    }
  }

  return pairs;
}

interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

function createColorResolver() {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return (cssColor: string): Rgba => {
    if (!ctx) return { r: 255, g: 255, b: 255, a: 1 };
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = cssColor;
    ctx.fillRect(0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    return {
      r: data[0] ?? 0,
      g: data[1] ?? 0,
      b: data[2] ?? 0,
      a: (data[3] ?? 255) / 255,
    };
  };
}

function compositeOver(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

function resolveEffectiveBackground(
  element: HTMLElement,
  resolveColor: (c: string) => Rgba,
  basePaper: Rgba,
): Rgba {
  const layers: Rgba[] = [];
  let current: HTMLElement | null = element;
  while (current) {
    const bgStr = getComputedStyle(current).backgroundColor;
    const bg = resolveColor(bgStr);
    if (bg.a > 0) {
      layers.push(bg);
      if (bg.a >= 0.99) break;
    }
    current = current.parentElement;
  }
  let acc = basePaper;
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    acc = compositeOver(layers[i]!, acc);
  }
  return acc;
}

function relativeLuminance(rgb: Rgba): number {
  const linearize = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(rgb.r) + 0.7152 * linearize(rgb.g) + 0.0722 * linearize(rgb.b);
}

function contrastRatio(fg: Rgba, bg: Rgba): number {
  const l1 = relativeLuminance(compositeOver(fg, bg));
  const l2 = relativeLuminance(bg);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

/** Walks visible text-bearing leaf elements and checks WCAG 2.1 contrast against resolved backgrounds. */
export function auditContrastWcagAA(
  root: HTMLElement,
  minRatio = 4.5,
  darkTheme = false,
): ContrastAuditResult {
  const resolveColor = createColorResolver();
  const basePaper: Rgba = darkTheme
    ? { r: 10, g: 10, b: 12, a: 1 }
    : { r: 255, g: 255, b: 255, a: 1 };

  const failures: ContrastFailure[] = [];
  let checked = 0;
  let passing = 0;
  let minObserved = 21;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const visitedElements = new Set<HTMLElement>();
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.textContent && node.textContent.trim().length > 0) {
      const parent = node.parentElement;
      if (parent && !visitedElements.has(parent) && isVisibleElement(parent)) {
        visitedElements.add(parent);
        const style = getComputedStyle(parent);
        const fg = resolveColor(style.color);
        const bg = resolveEffectiveBackground(parent, resolveColor, basePaper);
        const ratio = contrastRatio(fg, bg);
        checked += 1;
        minObserved = Math.min(minObserved, ratio);
        if (ratio + 0.05 >= minRatio) {
          passing += 1;
        } else {
          failures.push({
            text: node.textContent.trim().slice(0, 60),
            ratio: Math.round(ratio * 100) / 100,
            foreground: style.color,
            background: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
          });
        }
      }
    }
    node = walker.nextNode();
  }

  return {
    checked,
    passing,
    minRatio: checked > 0 ? Math.round(minObserved * 100) / 100 : 0,
    failures,
  };
}

function percentile(values: ReadonlyArray<number>, p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round((sorted[index] ?? 0) * 100) / 100;
}

/** Measures main-thread commit + forced layout cost across 20 cycles (Dash A29 non-accumulation). */
export async function runA29AccumulationCheck(
  root: HTMLElement,
  cycleFn: (iteration: number) => Promise<void>,
  layoutPulseFn?: () => void,
  iterations = 20,
): Promise<A29CycleResult> {
  // Two warm-up cycles establish initial memo/lazy allocations before baseline sampling.
  await cycleFn(0);
  await cycleFn(1);
  const baselineNodes = root.querySelectorAll("*").length;

  const tapLatencies: number[] = [];
  const mainThreadWorkMs: number[] = [];

  const previousWidth = root.style.width;
  try {
    for (let i = 0; i < iterations; i += 1) {
      const t0 = performance.now();
      await cycleFn(i + 2);
      const t1 = performance.now();
      tapLatencies.push(t1 - t0);

      const w0 = performance.now();
      if (layoutPulseFn) {
        layoutPulseFn();
      } else {
        // Alternate between phone (390px) and desktop (960px) widths to force real Blink style+layout recalc.
        root.style.width = i % 2 === 0 ? "390px" : "960px";
      }
      void root.offsetHeight;
      void root.getBoundingClientRect().height;
      mainThreadWorkMs.push(performance.now() - w0);
    }
  } finally {
    root.style.width = previousWidth;
  }

  const afterNodes = root.querySelectorAll("*").length;
  return {
    baselineNodes,
    afterNodes,
    domDelta: Math.abs(afterNodes - baselineNodes),
    latencyP95Ms: percentile(tapLatencies, 95),
    frameBudgetP99Ms: percentile(mainThreadWorkMs, 99),
  };
}

export function emitUxMetricsReport(summary: Record<string, unknown>): void {
  console.log(`UX_CLIMB_METRICS_JSON:${JSON.stringify(summary)}`);
}
