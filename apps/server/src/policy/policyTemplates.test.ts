import { assert, it } from "@effect/vitest";
import {
  ManagedPolicyDocument,
  ProviderDriverKind,
  SecurityPrivacyPosture,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  WINDOWS_POLICY_GROUPS,
  WINDOWS_POLICY_LISTS,
  WINDOWS_POLICY_VALUES,
} from "@t3tools/shared/managedPolicyFile";

import * as ManagedPolicy from "./ManagedPolicy.ts";
import {
  DEFAULT_PERSONAL_PRIVACY_POSTURE,
  listPersonalPrivacyPolicyPresets,
  macosProfile,
  personalPrivacyPolicyTemplate,
  windowsAdmx,
} from "./policyTemplates.ts";

it("gives every registry value the Windows reader accepts a Group Policy control", () => {
  const admx = windowsAdmx();
  for (const name of Object.keys(WINDOWS_POLICY_VALUES)) {
    assert.include(admx, `valueName="${name}"`);
  }
  for (const key of Object.keys(WINDOWS_POLICY_LISTS)) {
    assert.include(admx, `key="SOFTWARE\\Policies\\T3Tools\\T3Code\\${key}"`);
  }
  for (const name of Object.keys(WINDOWS_POLICY_GROUPS)) {
    assert.include(admx, `valueName="${name}"`);
  }
});

it("refuses a profile for a policy with a null value, which a plist cannot hold", () => {
  const profile = macosProfile(
    {
      schemaVersion: 1,
      organization: "Example Corp",
      settings: { defaultModelSelection: { value: null, locked: true } },
    },
    { profile: "profile-uuid", payload: "payload-uuid" },
  );
  assert.deepStrictEqual(profile, {
    _tag: "Invalid",
    reason:
      "settings.defaultModelSelection is null, which a configuration profile cannot hold; deploy this policy as a file.",
  });
});

it("keeps carriage returns in the macOS profile's provider environment strings", () => {
  const profile = macosProfile(
    {
      schemaVersion: 1,
      organization: "Example Corp",
      limits: {
        providers: {
          instances: {
            [ProviderDriverKind.make("claudeAgent")]: {
              locked: true,
              environment: [{ name: "EXAMPLE_PAYLOAD", value: "first\r\nsecond\rthird\n<&>" }],
            },
          },
        },
      },
    },
    { profile: "profile-uuid", payload: "payload-uuid" },
  );
  assert(profile._tag === "Valid");
  assert.include(profile.profile, "<string>first&#13;\nsecond&#13;third\n&lt;&amp;&gt;</string>");
});

it.effect(
  "personal privacy-posture presets decode and enforce cleanly with balanced-vaulted default",
  () =>
    Effect.gen(function* () {
      assert.equal(DEFAULT_PERSONAL_PRIVACY_POSTURE, "balanced-vaulted");
      const presets = listPersonalPrivacyPolicyPresets();
      assert.deepStrictEqual(
        presets.map((preset) => preset.posture),
        [...SecurityPrivacyPosture.literals],
      );
      const recommended = presets.filter((preset) => preset.recommended);
      assert.equal(recommended.length, 1);
      assert.equal(recommended[0]?.posture, "balanced-vaulted");

      const decodeDocument = Schema.decodeUnknownEffect(ManagedPolicyDocument);
      for (const preset of presets) {
        const decoded = yield* decodeDocument(preset.document);
        assert.equal(decoded.limits?.browserCookieImport, false);
        assert.equal(decoded.limits?.telemetry, false);
        assert.isDefined(decoded.limits?.maxRuntimeMode);
        assert.isDefined(decoded.limits?.clients);
        const compiled = yield* ManagedPolicy.fromDocument(`/test/${preset.posture}.json`, decoded);
        assert.equal(compiled.summary?.limits?.browserCookieImport, false);
        assert.equal(compiled.summary?.limits?.telemetry, false);
      }

      const localVault = personalPrivacyPolicyTemplate("local-vault", "Kevin Local");
      assert.equal(localVault.organization, "Kevin Local");
      assert.deepStrictEqual(localVault.limits?.clients, ["desktop", "local-browser"]);
      assert.equal(localVault.limits?.connect, false);
      assert.equal(localVault.limits?.maxRuntimeMode, "approval-required");

      const defaultTemplate = personalPrivacyPolicyTemplate();
      assert.equal(defaultTemplate.limits?.maxRuntimeMode, "auto-accept-edits");
    }),
);
