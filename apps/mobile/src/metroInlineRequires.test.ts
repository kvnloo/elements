import * as NodeModule from "node:module";

import { describe, expect, it } from "vite-plus/test";

const requireFromMobile = NodeModule.createRequire(new URL("../", import.meta.url));

describe("metro.config.js", () => {
  it("turns on inlineRequires so module evaluation moves from bundle start to first use", async () => {
    const config = (await requireFromMobile("./metro.config.js")) as {
      transformer: {
        getTransformOptions: () => Promise<{
          transform: { inlineRequires: boolean; experimentalImportSupport: boolean };
        }>;
      };
    };
    const options = await config.transformer.getTransformOptions();
    expect(options.transform.inlineRequires).toBe(true);
    expect(options.transform.experimentalImportSupport).toBe(true);
  });
});
