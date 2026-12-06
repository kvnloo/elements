import { BRAND_CONFIG } from "./brandData.generated.ts";

export type BrandWordmark = typeof BRAND_CONFIG.wordmark;
export type BrandHeaderWordmark = typeof BRAND_CONFIG.headerWordmark;

export interface BrandConfig {
  readonly name: string;
  readonly shortName: string;
  readonly wordmarkPrefix: string;
  readonly wordmarkSuffix: string;
  readonly productName: string;
  readonly nightlyProductName: string;
  readonly desktopClientLabel: string;
  readonly webClientLabel: string;
  readonly mobileClientLabel: string;
  readonly mobile: {
    readonly development: string;
    readonly preview: string;
    readonly production: string;
    readonly openuiLab: string;
  };
  readonly summary: string;
  readonly description: string;
  readonly unofficialNotice: string;
  readonly homepage: string;
  readonly repository: string;
  readonly issuesUrl: string;
  readonly upstreamRepo: string;
  readonly developer: string;
  readonly themeColor: string;
  readonly backgroundColor: string;
  readonly wordmark: BrandWordmark;
  readonly headerWordmark: BrandHeaderWordmark;
}

const T3_CODE_TEXT_PATTERN = /(?<![A-Za-z0-9_])T3(?:[ \u00a0]+Code|-Code(?=-))(?![A-Za-z0-9_])/g;

function readEnv(
  key: string,
  env?: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const source = env ?? (typeof process !== "undefined" ? process.env : undefined);
  const raw = source?.[key]?.trim();
  return raw && raw.length > 0 ? raw : undefined;
}

/**
 * Resolves runtime branding from `packages/z0-brand/brand.json` with optional env overrides.
 */
export function resolveBrandConfig(
  env?: Readonly<Record<string, string | undefined>>,
): BrandConfig {
  const name = readEnv("Z0_BRAND_NAME", env) ?? BRAND_CONFIG.name;
  const shortName = readEnv("Z0_BRAND_SHORT_NAME", env) ?? BRAND_CONFIG.shortName;
  const wordmarkPrefix = readEnv("Z0_BRAND_WORDMARK_PREFIX", env) ?? BRAND_CONFIG.wordmarkPrefix;
  const wordmarkSuffix = readEnv("Z0_BRAND_WORDMARK_SUFFIX", env) ?? BRAND_CONFIG.wordmarkSuffix;
  const customProduct = name !== BRAND_CONFIG.name;

  return {
    ...BRAND_CONFIG,
    name,
    shortName,
    wordmarkPrefix,
    wordmarkSuffix,
    productName:
      readEnv("Z0_BRAND_PRODUCT_NAME", env) ??
      (customProduct ? `${name} (Beta)` : BRAND_CONFIG.productName),
    nightlyProductName:
      readEnv("Z0_BRAND_NIGHTLY_PRODUCT_NAME", env) ??
      (customProduct ? `${name} (Nightly)` : BRAND_CONFIG.nightlyProductName),
    desktopClientLabel: customProduct ? `${name} Desktop` : BRAND_CONFIG.desktopClientLabel,
    webClientLabel: customProduct ? `${name} Web` : BRAND_CONFIG.webClientLabel,
    mobileClientLabel: customProduct ? `${name} Mobile` : BRAND_CONFIG.mobileClientLabel,
    mobile: customProduct
      ? {
          development: `${name} Dev`,
          preview: `${name} Preview`,
          production: name,
          openuiLab: `${name} OpenUI`,
        }
      : { ...BRAND_CONFIG.mobile },
    unofficialNotice: readEnv("Z0_BRAND_UNOFFICIAL_NOTICE", env) ?? BRAND_CONFIG.unofficialNotice,
  };
}

export const Z0_BRAND: BrandConfig = resolveBrandConfig();

export const Z0_WORDMARK: BrandWordmark = Z0_BRAND.wordmark;

/** Full `elements` text lockup (letters only in `textPath`, orbit dots in `dots`). */
export const Z0_HEADER_WORDMARK: BrandHeaderWordmark = Z0_BRAND.headerWordmark;

/**
 * Replaces standalone `T3 Code` display copy while preserving `T3 Connect`, `T3 Tools`, and URLs.
 */
export function rebrandText(input: string, brandName = Z0_BRAND.name): string {
  return input.replace(T3_CODE_TEXT_PATTERN, brandName);
}

/**
 * Rebrands string leaves in a loaded i18n translation catalog without mutating the source object.
 */
export function rebrandCatalog<T>(catalog: T, brandName = Z0_BRAND.name): T {
  if (typeof catalog === "string") {
    return rebrandText(catalog, brandName) as T;
  }
  if (Array.isArray(catalog)) {
    return catalog.map((item) => rebrandCatalog(item, brandName)) as T;
  }
  if (catalog !== null && typeof catalog === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(catalog)) {
      out[key] = rebrandCatalog(value, brandName);
    }
    return out as T;
  }
  return catalog;
}
