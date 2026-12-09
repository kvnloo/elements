/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated proof surface; English-only. */
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { OpenUiCharts } from "../openui/OpenUiCharts";
import { loadOpenUiCardFont } from "../openui/useOpenUiCardFonts";
import { OPENUI_APPS_PROOF_CODE } from "./openUiAppsProof";

const FONTS = ["google-sans", "inter-tight", "mona-sans"] as const;

/** Renders the four OpenUI app cards live and reports when their on-demand Android faces registered. */
export function Z0GalleryOpenUiApps() {
  const [fonts, setFonts] = useState<"loading" | "loaded">("loading");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one-shot proof signal for the device harness
  useEffect(() => {
    let live = true;
    void Promise.all(FONTS.map(loadOpenUiCardFont)).then(() => {
      if (live) setFonts("loaded");
    });
    return () => {
      live = false;
    };
  }, []);
  return (
    <View
      testID="z0-gallery-openui-apps"
      accessibilityLabel="z0-gallery-openui-apps"
      className="gap-2"
    >
      <AppText className="font-t3-bold text-base text-foreground">OpenUI app cards</AppText>
      <AppText
        testID="z0-gallery-openui-fonts-loaded"
        accessibilityLabel={`z0-gallery-openui-fonts-${fonts}`}
        className="text-xs text-foreground-muted"
      >
        {`openui fonts ${fonts}`}
      </AppText>
      <OpenUiCharts code={OPENUI_APPS_PROOF_CODE} />
    </View>
  );
}
