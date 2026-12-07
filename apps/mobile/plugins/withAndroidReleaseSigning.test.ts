import * as NodeModule from "node:module";
import { expect, it } from "vite-plus/test";

const { applyReleaseSigning } = NodeModule.createRequire(import.meta.url)(
  "./withAndroidReleaseSigning.cjs",
);

const GRADLE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            minifyEnabled true
        }
    }
}
`;

it("signs release with env-provided upload key and leaves debug alone", () => {
  const out: string = applyReleaseSigning(GRADLE);
  expect(out).toContain('storeFile file(System.getenv("Z0CODE_ANDROID_KEYSTORE"))');
  expect(out).toMatch(
    /release \{\n\s*\/\/ Caution[^\n]*\n\s*signingConfig signingConfigs\.release/,
  );
  expect(out).toContain("signingConfig signingConfigs.debug\n        }\n        release");
  expect(applyReleaseSigning(out)).toBe(out);
});

it("fails loudly when the Gradle layout changes", () => {
  expect(() => applyReleaseSigning("android {}")).toThrow("layout changed");
});
