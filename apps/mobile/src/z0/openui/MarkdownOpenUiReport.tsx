/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useMessages } from "gt-react-native";
import { lazy, Suspense, useContext, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { RenderErrorBoundary } from "../../components/RenderErrorBoundary";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { BLOCK_IMAGE_MENU_ACTIONS } from "../share/blockImageMenu";
import {
  captureMountedView,
  useBlockImageShare,
  type CaptureTarget,
} from "../share/useBlockImageShare";
import { OpenUiImageResolverContext } from "./openUiImageResolver";
import { usePinnedOpenUi } from "./PinnedOpenUiContext";

const Report = lazy(() =>
  import("./OpenUiReport").then((module) => ({ default: module.OpenUiReport })),
);
const Charts = lazy(() =>
  import("./OpenUiCharts").then((module) => ({ default: module.OpenUiCharts })),
);

function extractBoardTitle(code: string, version: 1 | 2): string {
  const match = /\bBoard\(\s*"([^"]+)"/.exec(code);
  if (match?.[1]?.trim()) return match[1].trim();
  return version === 2 ? "Visual board" : "Report";
}

/** Read-only native host for versioned report (v1) and visual board (v2) catalogs. */
export function MarkdownOpenUiReport({
  code,
  version,
  pinned = false,
}: {
  code: string;
  version: 1 | 2;
  pinned?: boolean;
}) {
  const pinning = usePinnedOpenUi();
  const resolver = useContext(OpenUiImageResolverContext);
  const { themeVariables } = useAppearancePreferences();
  const resolve = useMessages();
  const blockImage = useBlockImageShare();
  const reportRef = useRef<CaptureTarget>(null);
  const isPinned =
    pinning?.state.items.some(
      (item) => item.code === code && item.version === version && item.resolver === resolver,
    ) ?? false;
  const cannotPin = code.length > 65_536;
  // Chart boards are the answer itself, so they render as soon as the fence completes.
  const [showReport, setShowReport] = useState(version === 2 || pinned);
  const Renderer = version === 2 ? Charts : Report;
  const noun = version === 2 ? "visual" : "report";
  const quietTitle = extractBoardTitle(code, version);
  const iconMuted = themeVariables["--color-icon-muted"];
  const iconPrimary = themeVariables["--color-primary"];
  const source = (
    <ScrollView horizontal style={{ maxHeight: 240 }}>
      <AppText selectable className="p-3 font-mono text-xs">
        {code}
      </AppText>
    </ScrollView>
  );
  return (
    <View className="my-3 overflow-hidden rounded-xl border border-border">
      <View className="flex-row items-center justify-between gap-2 border-b border-border pl-3.5 pr-1 py-1">
        <AppText
          numberOfLines={1}
          ellipsizeMode="tail"
          className="flex-1 font-t3-medium text-xs text-foreground-secondary"
        >
          {quietTitle}
        </AppText>
        <View className="flex-row items-center">
          {pinning && !pinned ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isPinned ? "Pinned to thread dock" : "Pin to thread dock"}
              accessibilityState={{ selected: isPinned, disabled: isPinned || cannotPin }}
              disabled={isPinned || cannotPin}
              onPress={() => pinning.pin(code, version, resolver)}
              style={({ pressed }) => ({
                minWidth: 44,
                minHeight: 44,
                alignItems: "center",
                justifyContent: "center",
                opacity: isPinned || cannotPin ? 0.5 : pressed ? 0.65 : 1,
              })}
            >
              <SymbolView
                name={isPinned ? "pin.slash" : "pin"}
                size={15}
                tintColor={isPinned ? iconPrimary : iconMuted}
                type="monochrome"
              />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={showReport ? "Show source" : `Render ${noun}`}
            accessibilityState={{ selected: !showReport }}
            onPress={() => setShowReport((value) => !value)}
            style={({ pressed }) => ({
              minWidth: 44,
              minHeight: 44,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.65 : 1,
            })}
          >
            <SymbolView
              name={showReport ? "chevron.left.forwardslash.chevron.right" : "eye"}
              size={15}
              tintColor={showReport ? iconMuted : iconPrimary}
              type="monochrome"
            />
          </Pressable>
        </View>
      </View>
      {showReport ? (
        <RenderErrorBoundary
          resetKeys={[code]}
          renderFallback={() => (
            <>
              <AppText accessibilityRole="alert" className="p-3">
                {version === 2 ? "Visual" : "Report"} unavailable. Original source:
              </AppText>
              {source}
            </>
          )}
        >
          <Suspense fallback={<AppText className="p-3">Loading {noun}…</AppText>}>
            {blockImage.available ? (
              // A plain column wrapper, so the rendered report keeps its layout.
              <Menu
                shouldOpenOnLongPress
                actions={BLOCK_IMAGE_MENU_ACTIONS.map((action) => ({
                  ...action,
                  title: resolve(action.title),
                }))}
                onPressAction={({ nativeEvent }) => {
                  const capture = () => captureMountedView(reportRef);
                  void (nativeEvent.event === "copy-image"
                    ? blockImage.copyImage(capture, noun)
                    : blockImage.shareImage(capture, noun));
                }}
              >
                <View ref={reportRef} collapsable={false}>
                  <Renderer code={code} />
                </View>
              </Menu>
            ) : (
              <Renderer code={code} />
            )}
          </Suspense>
        </RenderErrorBoundary>
      ) : (
        source
      )}
    </View>
  );
}
