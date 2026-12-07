/**
 * Live mechanical enforcement probes ("Config is policy; the sandbox is the guarantee").
 * Surfaced during LLM-guided onboarding and in Elements' persistent Security Posture HUD.
 */
import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  IsoDateTime,
  NonNegativeInt,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const SecurityPrivacyPosture = Schema.Literals([
  "local-vault",
  "strict-zero-trust",
  "balanced-vaulted",
  "full-auto-scoped",
]);
export type SecurityPrivacyPosture = typeof SecurityPrivacyPosture.Type;

export const SecurityCanaryProbeStatus = Schema.Literals(["pass", "warn", "fail", "skipped"]);
export type SecurityCanaryProbeStatus = typeof SecurityCanaryProbeStatus.Type;

export const SecurityCanaryProbeCategory = Schema.Literals([
  "sandbox",
  "secrets",
  "browser",
  "policy",
  "network",
]);
export type SecurityCanaryProbeCategory = typeof SecurityCanaryProbeCategory.Type;

export const SecurityCanaryProbe = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  category: SecurityCanaryProbeCategory,
  status: SecurityCanaryProbeStatus,
  detail: Schema.String,
});
export type SecurityCanaryProbe = typeof SecurityCanaryProbe.Type;

export const SecurityCanaryInput = Schema.Struct({
  posture: Schema.optional(SecurityPrivacyPosture),
});
export type SecurityCanaryInput = typeof SecurityCanaryInput.Type;

export const SecurityCanaryResult = Schema.Struct({
  checkedAt: IsoDateTime,
  platform: TrimmedNonEmptyString,
  effectivePosture: SecurityPrivacyPosture,
  defaultRuntimeMode: TrimmedNonEmptyString,
  secretStoreEncrypted: Schema.Boolean,
  browserCookieImportBlocked: Schema.Boolean,
  sentinelProxyReady: Schema.Boolean,
  passedCount: NonNegativeInt,
  totalCount: NonNegativeInt,
  probes: ForwardCompatibleArray(SecurityCanaryProbe),
});
export type SecurityCanaryResult = typeof SecurityCanaryResult.Type;
