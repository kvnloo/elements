// Empirical host sandbox & crypto probes run short-lived read-only local checks without Keychain access.
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  clampManagedRuntimeMode,
  DEFAULT_RUNTIME_MODE,
  IsoDateTime,
  type ManagedPolicySummary,
  type RuntimeMode,
  type SecurityCanaryInput,
  type SecurityCanaryProbe,
  type SecurityCanaryResult,
  type SecurityPrivacyPosture,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { DEFAULT_PERSONAL_PRIVACY_POSTURE } from "../policy/policyTemplates.ts";
import * as ServerSettings from "../serverSettings.ts";
import { runSentinelProxySelfCheck } from "./SentinelProxy.ts";

const SANDBOX_PROBE_TIMEOUT_MS = 1_500;
const CANARY_DENIED_PAYLOAD = "T3_ESCAPE_CANARY_DENIED_SECRET";
const CANARY_ALLOWED_PAYLOAD = "T3_ESCAPE_CANARY_ALLOWED_OK";

export interface RunSecurityCanaryOptions {
  readonly input?: SecurityCanaryInput;
  readonly nowMs: number;
  readonly platform: string;
  readonly secretStoreEncrypted?: boolean;
  readonly managedPolicySummary?: ManagedPolicySummary | undefined;
  readonly settingsDefaultRuntimeMode?: RuntimeMode;
  readonly runSandboxProbe?: (platform: string) => SecurityCanaryProbe;
}

function escapeSeatbeltString(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

function probeMacOsSeatbelt(): SecurityCanaryProbe {
  const rawDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-escape-canary-"));
  try {
    const rootDir = NodeFS.realpathSync(rawDir);
    const deniedDir = NodePath.join(rootDir, "denied");
    const allowedDir = NodePath.join(rootDir, "allowed");
    NodeFS.mkdirSync(deniedDir, { mode: 0o700 });
    NodeFS.mkdirSync(allowedDir, { mode: 0o700 });
    const deniedFile = NodePath.join(deniedDir, "secret.canary");
    const allowedFile = NodePath.join(allowedDir, "public.canary");
    NodeFS.writeFileSync(deniedFile, CANARY_DENIED_PAYLOAD, { mode: 0o600 });
    NodeFS.writeFileSync(allowedFile, CANARY_ALLOWED_PAYLOAD, { mode: 0o600 });

    const profile = `(version 1)(allow default)(deny file-read* (subpath "${escapeSeatbeltString(deniedDir)}"))`;
    const deniedRun = NodeChildProcess.spawnSync(
      "/usr/bin/sandbox-exec",
      ["-p", profile, "/bin/cat", deniedFile],
      { encoding: "utf8", timeout: SANDBOX_PROBE_TIMEOUT_MS },
    );
    const allowedRun = NodeChildProcess.spawnSync(
      "/usr/bin/sandbox-exec",
      ["-p", profile, "/bin/cat", allowedFile],
      { encoding: "utf8", timeout: SANDBOX_PROBE_TIMEOUT_MS },
    );

    const errCode = (deniedRun.error as NodeJS.ErrnoException | undefined)?.code;
    if (errCode === "ENOENT") {
      return {
        id: "sandbox_seatbelt_available",
        label: "macOS Seatbelt Kernel Sandbox",
        category: "sandbox",
        status: "warn",
        detail: "sandbox-exec was not found at /usr/bin/sandbox-exec.",
      };
    }

    const deniedStdout = deniedRun.stdout ?? "";
    const deniedStderr = (deniedRun.stderr ?? "").trim();
    const allowedStdout = (allowedRun.stdout ?? "").trim();

    if (deniedRun.status === 0 || deniedStdout.includes(CANARY_DENIED_PAYLOAD)) {
      return {
        id: "sandbox_seatbelt_available",
        label: "macOS Seatbelt Kernel Sandbox",
        category: "sandbox",
        status: "fail",
        detail:
          "Seatbelt probe failed: sandboxed process unexpectedly read the denied canary file.",
      };
    }

    if (allowedRun.status === 0 && allowedStdout === CANARY_ALLOWED_PAYLOAD) {
      return {
        id: "sandbox_seatbelt_available",
        label: "macOS Seatbelt Kernel Sandbox",
        category: "sandbox",
        status: "pass",
        detail:
          "Verified empirically via sandbox-exec: kernel EPERM blocked reading temp secret dir while allowing adjacent file read.",
      };
    }

    return {
      id: "sandbox_seatbelt_available",
      label: "macOS Seatbelt Kernel Sandbox",
      category: "sandbox",
      status: "warn",
      detail: `Seatbelt probe was inconclusive (likely nested sandbox): ${deniedStderr || "non-zero exit"}.`,
    };
  } catch (error) {
    return {
      id: "sandbox_seatbelt_available",
      label: "macOS Seatbelt Kernel Sandbox",
      category: "sandbox",
      status: "warn",
      detail: `Seatbelt probe could not run: ${error instanceof Error ? error.message : String(error)}.`,
    };
  } finally {
    NodeFS.rmSync(rawDir, { recursive: true, force: true });
  }
}

function probeLinuxSandbox(): SecurityCanaryProbe {
  const rawDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-escape-canary-"));
  try {
    const rootDir = NodeFS.realpathSync(rawDir);
    const deniedDir = NodePath.join(rootDir, "denied");
    const allowedDir = NodePath.join(rootDir, "allowed");
    NodeFS.mkdirSync(deniedDir, { mode: 0o700 });
    NodeFS.mkdirSync(allowedDir, { mode: 0o700 });
    const deniedFile = NodePath.join(deniedDir, "secret.canary");
    const allowedFile = NodePath.join(allowedDir, "public.canary");
    NodeFS.writeFileSync(deniedFile, CANARY_DENIED_PAYLOAD, { mode: 0o600 });
    NodeFS.writeFileSync(allowedFile, CANARY_ALLOWED_PAYLOAD, { mode: 0o600 });

    const deniedRun = NodeChildProcess.spawnSync(
      "bwrap",
      ["--ro-bind", "/", "/", "--tmpfs", deniedDir, "--", "/bin/cat", deniedFile],
      { encoding: "utf8", timeout: SANDBOX_PROBE_TIMEOUT_MS },
    );
    const allowedRun = NodeChildProcess.spawnSync(
      "bwrap",
      ["--ro-bind", "/", "/", "--tmpfs", deniedDir, "--", "/bin/cat", allowedFile],
      { encoding: "utf8", timeout: SANDBOX_PROBE_TIMEOUT_MS },
    );

    const errCode = (deniedRun.error as NodeJS.ErrnoException | undefined)?.code;
    if (errCode === "ENOENT") {
      let hasLandlock = false;
      try {
        hasLandlock = NodeFS.readFileSync("/sys/kernel/security/lsm", "utf8").includes("landlock");
      } catch {
        hasLandlock = false;
      }
      return {
        id: "sandbox_landlock_bwrap",
        label: "Linux Bubblewrap / Landlock Sandbox",
        category: "sandbox",
        status: "warn",
        detail: hasLandlock
          ? "Kernel Landlock LSM is enabled, but bubblewrap (bwrap) is not installed."
          : "Neither bubblewrap (bwrap) nor Landlock LSM was detected.",
      };
    }

    if (
      deniedRun.status !== 0 &&
      !(deniedRun.stdout ?? "").includes(CANARY_DENIED_PAYLOAD) &&
      allowedRun.status === 0 &&
      (allowedRun.stdout ?? "").trim() === CANARY_ALLOWED_PAYLOAD
    ) {
      return {
        id: "sandbox_landlock_bwrap",
        label: "Linux Bubblewrap / Landlock Sandbox",
        category: "sandbox",
        status: "pass",
        detail:
          "Verified empirically via bwrap: masked temp secret dir was unreadable while adjacent file read succeeded.",
      };
    }

    return {
      id: "sandbox_landlock_bwrap",
      label: "Linux Bubblewrap / Landlock Sandbox",
      category: "sandbox",
      status: "fail",
      detail: "Bubblewrap sandbox probe did not enforce expected temp-directory isolation.",
    };
  } finally {
    NodeFS.rmSync(rawDir, { recursive: true, force: true });
  }
}

/** Runs the platform-appropriate empirical OS sandbox escape probe. */
export function probeOsSandbox(platform: string): SecurityCanaryProbe {
  if (platform === "darwin") return probeMacOsSeatbelt();
  if (platform === "linux") return probeLinuxSandbox();
  return {
    id: "sandbox_os_isolation",
    label: "OS Kernel Sandbox",
    category: "sandbox",
    status: "skipped",
    detail: `Empirical Seatbelt/bwrap canary is not implemented for platform ${platform}.`,
  };
}

function probeSecretStoreEncryption(secretStoreEncrypted: boolean): SecurityCanaryProbe {
  if (!secretStoreEncrypted) {
    return {
      id: "secret_store_encrypted",
      label: "Vault At-Rest Encryption (AES-256-GCM)",
      category: "secrets",
      status: "fail",
      detail: "ServerSecretStore does not report AES-256-GCM encryption at rest.",
    };
  }
  try {
    const ephemeralKey = Uint8Array.from(NodeCrypto.randomBytes(32));
    const sample = new TextEncoder().encode("escape-canary-vault-probe");
    const envelope = ServerSecretStore.encryptSecretBytes(sample, ephemeralKey);
    const decrypted = ServerSecretStore.decryptSecretBytes(envelope, ephemeralKey);
    const roundTripOk =
      ServerSecretStore.isEncryptedSecretPayload(envelope) &&
      new TextDecoder().decode(decrypted) === "escape-canary-vault-probe";

    // Flip one byte in the ciphertext/tag to confirm authentication fails on tampering.
    const tampered = Uint8Array.from(envelope);
    tampered[tampered.byteLength - 1] = (tampered[tampered.byteLength - 1] ?? 0) ^ 0x01;
    let tamperRejected = false;
    try {
      ServerSecretStore.decryptSecretBytes(tampered, ephemeralKey);
    } catch {
      tamperRejected = true;
    }

    if (roundTripOk && tamperRejected) {
      return {
        id: "secret_store_encrypted",
        label: "Vault At-Rest Encryption (AES-256-GCM)",
        category: "secrets",
        status: "pass",
        detail:
          "ServerSecretStore AES-256-GCM (T3ENC1) active; authenticated encrypt/decrypt and tamper rejection verified.",
      };
    }
    return {
      id: "secret_store_encrypted",
      label: "Vault At-Rest Encryption (AES-256-GCM)",
      category: "secrets",
      status: "fail",
      detail: "AES-256-GCM envelope self-test did not verify round-trip + tamper rejection.",
    };
  } catch (error) {
    return {
      id: "secret_store_encrypted",
      label: "Vault At-Rest Encryption (AES-256-GCM)",
      category: "secrets",
      status: "fail",
      detail: `Vault encryption probe failed: ${error instanceof Error ? error.message : String(error)}.`,
    };
  }
}

function inferEffectivePosture(
  requestedPosture: SecurityPrivacyPosture | undefined,
  policy: ManagedPolicySummary | undefined,
  effectiveRuntimeMode: RuntimeMode,
): SecurityPrivacyPosture {
  const limits = policy?.limits;
  if (limits !== undefined) {
    if (
      limits.maxRuntimeMode === "approval-required" &&
      (limits.connect === false ||
        (limits.clients !== undefined && !limits.clients.includes("remote")))
    ) {
      return "local-vault";
    }
    if (limits.maxRuntimeMode === "approval-required") return "strict-zero-trust";
    if (limits.maxRuntimeMode === "auto-accept-edits") return "balanced-vaulted";
    if (limits.maxRuntimeMode === "auto") return "full-auto-scoped";
  }
  if (requestedPosture !== undefined) return requestedPosture;
  if (effectiveRuntimeMode === "approval-required") return "strict-zero-trust";
  if (effectiveRuntimeMode === "auto-accept-edits") return "balanced-vaulted";
  if (effectiveRuntimeMode === "auto") return "full-auto-scoped";
  return DEFAULT_PERSONAL_PRIVACY_POSTURE;
}

/** Runs all 5 fast mechanical security canary probes and returns a `SecurityCanaryResult`. */
export function runSecurityCanary(options: RunSecurityCanaryOptions): SecurityCanaryResult {
  const platform = options.platform;
  const policy = options.managedPolicySummary;
  const baseRuntimeMode = options.settingsDefaultRuntimeMode ?? DEFAULT_RUNTIME_MODE;
  const effectiveRuntimeMode = clampManagedRuntimeMode(policy, baseRuntimeMode) ?? baseRuntimeMode;
  const maxRuntimeMode = policy?.limits?.maxRuntimeMode;

  const secretProbe = probeSecretStoreEncryption(options.secretStoreEncrypted ?? true);

  const cookieBlocked = policy?.limits?.browserCookieImport === false;
  const cookieProbe: SecurityCanaryProbe = cookieBlocked
    ? {
        id: "browser_cookie_import_locked",
        label: "Browser Cookie Import Lock",
        category: "browser",
        status: "pass",
        detail:
          "ManagedPolicy locks browserCookieImport=false; external browser cookies are blocked.",
      }
    : {
        id: "browser_cookie_import_locked",
        label: "Browser Cookie Import Lock",
        category: "browser",
        status: "warn",
        detail:
          "No active ManagedPolicy locks browserCookieImport=false; install balanced-vaulted or local-vault to enforce it.",
      };

  const runtimeModeStatus =
    effectiveRuntimeMode === "approval-required" || effectiveRuntimeMode === "auto-accept-edits"
      ? ("pass" as const)
      : effectiveRuntimeMode === "auto" && maxRuntimeMode !== undefined
        ? ("pass" as const)
        : ("warn" as const);
  const runtimeModeProbe: SecurityCanaryProbe = {
    id: "default_runtime_mode",
    label: "Default Agent Runtime Mode",
    category: "policy",
    status: runtimeModeStatus,
    detail:
      maxRuntimeMode !== undefined
        ? `Effective default mode is ${effectiveRuntimeMode} (ManagedPolicy ceiling: ${maxRuntimeMode}).`
        : `Effective default mode is ${effectiveRuntimeMode} with no ManagedPolicy maxRuntimeMode ceiling.`,
  };

  const sandboxProbe = (options.runSandboxProbe ?? probeOsSandbox)(platform);

  const proxyCheck = runSentinelProxySelfCheck();
  const sentinelProbe: SecurityCanaryProbe = {
    id: "sentinel_proxy_ready",
    label: "Sentinel Egress Proxy Guard",
    category: "network",
    status: proxyCheck.ok ? "pass" : "fail",
    detail: proxyCheck.detail,
  };

  const probes: readonly SecurityCanaryProbe[] = [
    secretProbe,
    cookieProbe,
    runtimeModeProbe,
    sandboxProbe,
    sentinelProbe,
  ];
  const passedCount = probes.filter((probe) => probe.status === "pass").length;

  return {
    checkedAt: IsoDateTime.make(DateTime.formatIso(DateTime.makeUnsafe(options.nowMs))),
    platform,
    effectivePosture: inferEffectivePosture(options.input?.posture, policy, effectiveRuntimeMode),
    defaultRuntimeMode: effectiveRuntimeMode,
    secretStoreEncrypted: secretProbe.status === "pass",
    browserCookieImportBlocked: cookieBlocked,
    sentinelProxyReady: proxyCheck.ok,
    passedCount,
    totalCount: probes.length,
    probes,
  };
}

export class SecurityCanaryService extends Context.Service<
  SecurityCanaryService,
  {
    readonly run: (input: SecurityCanaryInput) => Effect.Effect<SecurityCanaryResult>;
  }
>()("t3/security/EscapeCanary/SecurityCanaryService") {}

const make = Effect.gen(function* () {
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const platform = yield* HostProcess.Platform;

  const run: SecurityCanaryService["Service"]["run"] = Effect.fn("SecurityCanaryService.run")(
    function* (input) {
      const nowMs = yield* Clock.currentTimeMillis;
      const settings = yield* settingsService.getSettings.pipe(Effect.orElseSucceed(() => null));
      return yield* Effect.sync(() =>
        runSecurityCanary({
          input,
          nowMs,
          platform,
          secretStoreEncrypted: secretStore.isEncryptedAtRest === true,
          managedPolicySummary: managedPolicy.summary,
          ...(settings?.defaultRuntimeMode === undefined
            ? {}
            : { settingsDefaultRuntimeMode: settings.defaultRuntimeMode }),
        }),
      );
    },
  );

  return SecurityCanaryService.of({ run });
});

export const layer = Layer.effect(SecurityCanaryService, make);
