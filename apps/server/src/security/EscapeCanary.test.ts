import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS, SecurityCanaryResult } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { personalPrivacyPolicyTemplate } from "../policy/policyTemplates.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as EscapeCanary from "./EscapeCanary.ts";

const decodeResult = Schema.decodeUnknownSync(SecurityCanaryResult);

describe("EscapeCanary", () => {
  it.effect("runs empirical probes including macOS Seatbelt EPERM enforcement", () =>
    Effect.gen(function* () {
      const platform = yield* HostProcess.Platform;
      const result = EscapeCanary.runSecurityCanary({
        nowMs: 1_765_000_000_000,
        platform,
        secretStoreEncrypted: true,
        managedPolicySummary: {
          organization: "Personal Vault (Balanced)",
          lockedSettings: [],
          limits: {
            browserCookieImport: false,
            maxRuntimeMode: "auto-accept-edits",
            clients: ["desktop", "local-browser", "remote"],
          },
        },
        settingsDefaultRuntimeMode: "full-access",
      });

      decodeResult(result);

      assert.equal(result.totalCount, 5);
      assert.equal(result.effectivePosture, "balanced-vaulted");
      assert.equal(result.defaultRuntimeMode, "auto-accept-edits");
      assert.isTrue(result.secretStoreEncrypted);
      assert.isTrue(result.browserCookieImportBlocked);
      assert.isTrue(result.sentinelProxyReady);

      const byId = new Map(result.probes.map((probe) => [probe.id, probe]));
      assert.equal(byId.get("secret_store_encrypted")?.status, "pass");
      assert.equal(byId.get("browser_cookie_import_locked")?.status, "pass");
      assert.equal(byId.get("default_runtime_mode")?.status, "pass");
      assert.equal(byId.get("sentinel_proxy_ready")?.status, "pass");

      if (platform === "darwin") {
        const seatbelt = byId.get("sandbox_seatbelt_available");
        assert.isDefined(seatbelt);
        assert.equal(seatbelt?.status, "pass");
        assert.include(seatbelt?.detail ?? "", "EPERM");
        assert.equal(result.passedCount, 5);
      }
    }),
  );

  it("reports failures and warnings when vault encryption or policy locks are absent", () => {
    const result = EscapeCanary.runSecurityCanary({
      input: { posture: "strict-zero-trust" },
      nowMs: 1_765_000_000_000,
      platform: "win32",
      secretStoreEncrypted: false,
      managedPolicySummary: undefined,
      settingsDefaultRuntimeMode: "full-access",
    });

    assert.equal(result.effectivePosture, "strict-zero-trust");
    assert.equal(result.defaultRuntimeMode, "full-access");
    assert.isFalse(result.secretStoreEncrypted);
    assert.isFalse(result.browserCookieImportBlocked);
    assert.isTrue(result.sentinelProxyReady);

    const byId = new Map(result.probes.map((probe) => [probe.id, probe]));
    assert.equal(byId.get("secret_store_encrypted")?.status, "fail");
    assert.equal(byId.get("browser_cookie_import_locked")?.status, "warn");
    assert.equal(byId.get("default_runtime_mode")?.status, "warn");
    assert.equal(byId.get("sandbox_os_isolation")?.status, "skipped");
    assert.equal(byId.get("sentinel_proxy_ready")?.status, "pass");
  });

  it.effect("SecurityCanaryService reads live ServerSecretStore and ManagedPolicy layers", () =>
    Effect.gen(function* () {
      const service = yield* EscapeCanary.SecurityCanaryService;
      const result = yield* service.run({});
      decodeResult(result);

      assert.equal(result.effectivePosture, "local-vault");
      assert.equal(result.defaultRuntimeMode, "approval-required");
      assert.isTrue(result.secretStoreEncrypted);
      assert.isTrue(result.browserCookieImportBlocked);
      assert.isTrue(result.sentinelProxyReady);
    }).pipe(
      Effect.provide(
        EscapeCanary.layer.pipe(
          Layer.provide(
            ServerSecretStore.layer.pipe(
              Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-canary-svc-" })),
            ),
          ),
          Layer.provide(ManagedPolicy.layerTest(personalPrivacyPolicyTemplate("local-vault"))),
          Layer.provide(
            Layer.mock(ServerSettings.ServerSettingsService)({
              getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
            }),
          ),
          Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
  );
});
