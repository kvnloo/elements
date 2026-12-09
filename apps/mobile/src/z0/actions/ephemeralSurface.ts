/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import {
  colorToHexAlpha,
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "../../lib/mobileTheme";
import { createStore } from "../store";

export interface EphemeralOverlayColors {
  readonly cardBg: string;
  readonly border: string;
  readonly foreground: string;
  readonly muted: string;
  readonly primary: string;
  readonly primaryFg: string;
}

/** Resolves opaque Plane-C overlay tokens with WCAG contrast even under translucent window glass. */
export function resolveEphemeralOverlayColors(
  variables: MobileThemeVariables,
): EphemeralOverlayColors {
  const opaqueScreen = colorToHexAlpha(themeColorWithAlpha(variables["--color-screen"], 1));
  const cardAlt = colorToHexAlpha(themeColorWithAlpha(variables["--color-card-alt"], 1));
  const cardBg = /^#[\da-f]{6}$/iu.test(cardAlt)
    ? cardAlt
    : flattenThemeColor(variables["--color-card"], opaqueScreen);
  const border = flattenThemeColor(variables["--color-border"], cardBg);
  const foreground = themeColorWithContrast(
    flattenThemeColor(variables["--color-foreground"], cardBg),
    cardBg,
    4.5,
  );
  const muted = themeColorWithContrast(
    flattenThemeColor(variables["--color-foreground-muted"], cardBg),
    cardBg,
    3.5,
  );
  const primary = flattenThemeColor(variables["--color-primary"], cardBg);
  const primaryFg = themeColorWithContrast(
    flattenThemeColor(variables["--color-primary-foreground"], primary),
    primary,
    4.5,
  );
  return { cardBg, border, foreground, muted, primary, primaryFg };
}

export type EphemeralSurfacePlacement = "floating" | "sheet" | "dock";

export interface EphemeralSurface {
  readonly id: string;
  readonly title: string;
  /** Self-contained HTML document (inline style/script). Mutually exclusive with `uri`. */
  readonly html?: string;
  /** Already-hosted inline HTML render URL (promoted via `window.elements.pin()`). */
  readonly uri?: string;
  readonly height: number;
  readonly placement: EphemeralSurfacePlacement;
  readonly collapsed: boolean;
  readonly createdAt: number;
}

export interface ShowEphemeralSurfaceInput {
  readonly id?: string;
  readonly title?: string;
  readonly html?: string;
  readonly uri?: string;
  readonly height?: number;
  readonly placement?: EphemeralSurfacePlacement;
}

export const EPHEMERAL_SURFACE_MAX_HTML_BYTES = 512_000;
export const EPHEMERAL_SURFACE_MIN_HEIGHT = 72;
export const EPHEMERAL_SURFACE_MAX_HEIGHT = 540;
export const EPHEMERAL_SURFACE_DEFAULT_HEIGHT = 220;

const PLACEMENTS: ReadonlyArray<EphemeralSurfacePlacement> = ["floating", "sheet", "dock"];
const MAX_TITLE_LENGTH = 80;

let nextSurfaceCounter = 0;

export function clampEphemeralSurfaceHeight(value: unknown): number {
  const num = typeof value === "string" ? Number.parseFloat(value) : value;
  if (typeof num !== "number" || !Number.isFinite(num)) return EPHEMERAL_SURFACE_DEFAULT_HEIGHT;
  return Math.round(
    Math.min(EPHEMERAL_SURFACE_MAX_HEIGHT, Math.max(EPHEMERAL_SURFACE_MIN_HEIGHT, num)),
  );
}

export function parseEphemeralSurfacePlacement(value: unknown): EphemeralSurfacePlacement {
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase() as EphemeralSurfacePlacement;
    if (PLACEMENTS.includes(lower)) return lower;
  }
  return "floating";
}

function sanitizeTitle(value: unknown): string {
  if (typeof value !== "string") return "Ephemeral control";
  const cleaned = value.trim().replace(/\s+/gu, " ").slice(0, MAX_TITLE_LENGTH);
  return cleaned.length > 0 ? cleaned : "Ephemeral control";
}

function isLoopbackUri(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?(?:\/|$)/iu.test(value.trim())
  );
}

function isSafeUri(value: unknown, allowTrustedOrigin: boolean): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return allowTrustedOrigin ? /^https?:\/\//iu.test(trimmed) : isLoopbackUri(trimmed);
}

export function parseShowEphemeralSurfaceInput(
  raw: unknown,
  options?: { readonly allowTrustedOriginUri?: boolean },
): ShowEphemeralSurfaceInput | null {
  let candidate = raw;
  if (typeof candidate === "string") {
    const trimmed = candidate.trim();
    if (trimmed.startsWith("{")) {
      try {
        candidate = JSON.parse(trimmed);
      } catch {
        return null;
      }
    } else if (trimmed.startsWith("<")) {
      candidate = { html: trimmed };
    } else if (isLoopbackUri(trimmed)) {
      let title: string | undefined;
      let height: number | undefined;
      let placement: EphemeralSurfacePlacement | undefined;
      try {
        const parsedUrl = new URL(trimmed);
        const qTitle = parsedUrl.searchParams.get("title");
        if (qTitle) title = qTitle;
        const qHeight = parsedUrl.searchParams.get("height");
        if (qHeight) height = clampEphemeralSurfaceHeight(qHeight);
        const qPlacement = parsedUrl.searchParams.get("placement");
        if (qPlacement) placement = parseEphemeralSurfacePlacement(qPlacement);
      } catch {
        // Keep bare URI if query parsing fails.
      }
      candidate = {
        uri: trimmed,
        ...(title ? { title } : {}),
        ...(height !== undefined ? { height } : {}),
        ...(placement ? { placement } : {}),
      };
    } else {
      return null;
    }
  }
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) return null;
  const record = candidate as Record<string, unknown>;
  const html = typeof record.html === "string" ? record.html.trim() : undefined;
  const uri = isSafeUri(record.uri, options?.allowTrustedOriginUri === true)
    ? record.uri.trim()
    : undefined;
  if ((!html && !uri) || (html && uri)) return null;
  if (html !== undefined && html.length > EPHEMERAL_SURFACE_MAX_HTML_BYTES) return null;
  const id =
    typeof record.id === "string" && record.id.trim().length > 0
      ? record.id.trim().slice(0, 64)
      : undefined;
  return {
    ...(id ? { id } : {}),
    ...(typeof record.title === "string" ? { title: record.title } : {}),
    ...(html ? { html } : {}),
    ...(uri ? { uri } : {}),
    ...(record.height !== undefined ? { height: clampEphemeralSurfaceHeight(record.height) } : {}),
    ...(record.placement !== undefined
      ? { placement: parseEphemeralSurfacePlacement(record.placement) }
      : {}),
  };
}

export const ephemeralSurfaceStore = createStore<EphemeralSurface | null>(null);

export function showEphemeralSurface(input: ShowEphemeralSurfaceInput): EphemeralSurface {
  const surface: EphemeralSurface = {
    id: input.id ?? `surface-${++nextSurfaceCounter}`,
    title: sanitizeTitle(input.title),
    ...(input.html !== undefined ? { html: input.html } : {}),
    ...(input.uri !== undefined ? { uri: input.uri } : {}),
    height: clampEphemeralSurfaceHeight(input.height),
    placement: parseEphemeralSurfacePlacement(input.placement),
    collapsed: false,
    createdAt: Date.now(),
  };
  ephemeralSurfaceStore.set(surface);
  return surface;
}

export function dismissEphemeralSurface(): boolean {
  if (ephemeralSurfaceStore.get() === null) return false;
  ephemeralSurfaceStore.set(null);
  return true;
}

export function toggleEphemeralSurfaceCollapsed(): void {
  ephemeralSurfaceStore.set((current) =>
    current ? { ...current, collapsed: !current.collapsed } : null,
  );
}

export function updateEphemeralSurfaceHeight(height: number): void {
  const clamped = clampEphemeralSurfaceHeight(height);
  ephemeralSurfaceStore.set((current) =>
    current && current.height !== clamped ? { ...current, height: clamped } : current,
  );
}
