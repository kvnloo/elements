/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import {
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  injectHtmlRenderBootstrap,
  type HtmlRenderTheme,
} from "@t3tools/shared/htmlRender";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { mobileHtmlRenderTheme } from "../../lib/htmlRenderTheme";
import { flattenThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
import { drivingMode } from "./drivingMode";
import {
  ELEMENTS_BRIDGE_INJECTED_SCRIPT,
  elementsBridgeInjectScript,
  elementsBridgeResponseMessage,
  elementsBridgeStateNotification,
  handleElementsBridgeRequest,
  readElementsBridgeRequest,
} from "./elementsBridge";
import { clearEphemeralPalette, ephemeralPaletteStore } from "./ephemeralPalette";
import {
  dismissEphemeralSurface,
  ephemeralSurfaceStore,
  toggleEphemeralSurfaceCollapsed,
  type EphemeralSurface,
} from "./ephemeralSurface";
import { runZ0ActionVisibly } from "./notice";
import { getZ0AppState, subscribeZ0ActionState } from "./z0Action";

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function inlineRootThemeCss(theme: HtmlRenderTheme): string {
  const vars = Object.entries(theme.variables)
    .map(([key, value]) => `${key}:${value};`)
    .join("");
  return `<style id="t3-elements-initial-theme">:root{color-scheme:${theme.appearance};${vars}}</style>`;
}

/** Mounted per surface id so `initialTheme` freezes once and theme updates stream via postMessage without reloading JS timers. */
function EphemeralSurfaceWebView(props: {
  readonly surface: EphemeralSurface;
  readonly htmlTheme: HtmlRenderTheme;
  readonly cardBg: string;
}) {
  const { surface, htmlTheme, cardBg } = props;
  const [initialTheme] = useState(htmlTheme);
  const webViewRef = useRef<WebView<object>>(null);
  const loadedRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes live theme changes into the running ephemeral WebView without reloading its JS timers/state.
  useEffect(() => {
    if (!loadedRef.current) return;
    webViewRef.current?.injectJavaScript(
      `window.postMessage(${JSON.stringify(htmlRenderThemeMessage(htmlTheme))}, "*"); true;`,
    );
  }, [htmlTheme]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forwards host state updates to `window.elements.onState` listeners.
  useEffect(() => {
    return subscribeZ0ActionState(() => {
      if (!loadedRef.current) return;
      const snapshot = getZ0AppState();
      if (!snapshot) return;
      webViewRef.current?.injectJavaScript(
        elementsBridgeInjectScript(elementsBridgeStateNotification(snapshot)),
      );
    });
  }, []);

  const source = useMemo(() => {
    if (surface.uri) {
      return { uri: surface.uri + htmlRenderThemeFragment(initialTheme) };
    }
    const bootstrapped = injectHtmlRenderBootstrap(surface.html ?? "");
    const withTheme = bootstrapped.replace("</head>", `${inlineRootThemeCss(initialTheme)}</head>`);
    return { html: withTheme, baseUrl: "https://elements.local/" };
  }, [surface, initialTheme]);

  return (
    <View style={{ height: surface.height, backgroundColor: cardBg }}>
      <WebView<object>
        ref={webViewRef}
        source={source}
        accessibilityLabel={surface.title}
        style={{ flex: 1, backgroundColor: cardBg }}
        originWhitelist={["https://elements.local*", "https://*", "http://*", "about:*"]}
        onShouldStartLoadWithRequest={(request) => {
          if (request.isTopFrame === false) return true;
          if (surface.uri) {
            return request.url.split("#", 1)[0] === surface.uri.split("#", 1)[0];
          }
          return request.url === "about:blank" || request.url.startsWith("https://elements.local/");
        }}
        javaScriptEnabled
        domStorageEnabled={false}
        allowsInlineMediaPlayback
        nestedScrollEnabled
        bounces={false}
        injectedJavaScriptBeforeContentLoaded={ELEMENTS_BRIDGE_INJECTED_SCRIPT}
        onLoadEnd={() => {
          loadedRef.current = true;
          webViewRef.current?.injectJavaScript(
            `window.postMessage(${JSON.stringify(htmlRenderThemeMessage(htmlTheme))}, "*"); true;`,
          );
          const snapshot = getZ0AppState();
          if (snapshot) {
            webViewRef.current?.injectJavaScript(
              elementsBridgeInjectScript(elementsBridgeStateNotification(snapshot)),
            );
          }
        }}
        onMessage={(event: WebViewMessageEvent) => {
          const parsed = parseJson(event.nativeEvent.data);
          const req = readElementsBridgeRequest(parsed);
          if (!req) return;
          const response = handleElementsBridgeRequest(req, {
            ...(surface.uri ? { sourceUri: surface.uri } : {}),
            ...(surface.html ? { sourceHtml: surface.html } : {}),
            defaultTitle: surface.title,
          });
          webViewRef.current?.injectJavaScript(
            elementsBridgeInjectScript(elementsBridgeResponseMessage(response.id, response.result)),
          );
        }}
      />
    </View>
  );
}

/**
 * Floating / sheet / docked overlay mounted at app root inside `Z0ActionHost`.
 * Hosts agent-created ephemeral HTML+JS micro-apps with the live `window.elements` bridge.
 */
export function EphemeralSurfaceOverlay() {
  const surface = ephemeralSurfaceStore.useStore((s) => s);
  const ephemeralPalette = ephemeralPaletteStore.useStore((s) => s);
  const driving = drivingMode.useStore((s) => s);
  const insets = useSafeAreaInsets();
  const { themeId, themeAppearance, themeVariables, paletteThemeActive } =
    useAppearancePreferences();

  const rawScreen = themeColorWithAlpha(themeVariables["--color-screen"], 1);
  const opaqueCardBg = themeColorWithAlpha(
    flattenThemeColor(themeVariables["--color-card"], rawScreen),
    1,
  );
  const htmlTheme = useMemo(() => {
    const screen = themeColorWithAlpha(themeVariables["--color-screen"], 1);
    const card = themeColorWithAlpha(flattenThemeColor(themeVariables["--color-card"], screen), 1);
    const base = mobileHtmlRenderTheme({
      themeId,
      appearance: themeAppearance,
      variables: themeVariables,
      systemColors: paletteThemeActive,
      platform: Platform.OS,
    });
    return {
      ...base,
      variables: {
        ...base.variables,
        "--background": card,
        "--card": card,
      },
    };
  }, [themeId, themeAppearance, themeVariables, paletteThemeActive]);

  if (!surface || driving) return null;

  const cardBg = opaqueCardBg;
  const border = themeColorWithAlpha(
    flattenThemeColor(themeVariables["--color-border"], rawScreen),
    1,
  );
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];

  const isSheet = surface.placement === "sheet";
  const isDock = surface.placement === "dock";
  const bottomOffset = isSheet ? 0 : isDock ? insets.bottom + 8 : insets.bottom + 148;

  return (
    <View
      testID="z0-ephemeral-surface-overlay"
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: isSheet ? 0 : 12,
        right: isSheet ? 0 : 12,
        bottom: bottomOffset,
        zIndex: 40,
      }}
    >
      <View
        style={{
          borderRadius: isSheet ? 24 : 20,
          borderBottomLeftRadius: isSheet ? 0 : 20,
          borderBottomRightRadius: isSheet ? 0 : 20,
          borderWidth: 1,
          borderColor: border,
          backgroundColor: cardBg,
          overflow: "hidden",
          paddingBottom: isSheet ? insets.bottom + 6 : 0,
          elevation: 12,
          shadowColor: "#000",
          shadowOpacity: 0.28,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 6 },
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingLeft: 14,
            paddingRight: 6,
            paddingVertical: 4,
            minHeight: 48,
            borderBottomWidth: surface.collapsed ? 0 : 1,
            borderBottomColor: border,
            gap: 8,
          }}
        >
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: primary,
              }}
            />
            <Text
              numberOfLines={1}
              style={{ flex: 1, color: foreground, fontSize: 14, fontWeight: "700" }}
            >
              {ephemeralPalette ? `${surface.title} · ${ephemeralPalette.name}` : surface.title}
            </Text>
          </View>
          {ephemeralPalette ? (
            <Pressable
              testID="z0-ephemeral-surface-keep"
              accessibilityRole="button"
              accessibilityLabel={`Keep ${ephemeralPalette.name} theme`}
              hitSlop={6}
              onPress={() => void runZ0ActionVisibly("save_palette", {})}
              style={{
                minHeight: 34,
                paddingHorizontal: 14,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: primary,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ color: primaryFg, fontSize: 13, fontWeight: "700" }}>Keep</Text>
            </Pressable>
          ) : null}
          <Pressable
            testID="z0-ephemeral-surface-collapse"
            accessibilityRole="button"
            accessibilityLabel={surface.collapsed ? "Expand overlay" : "Collapse overlay"}
            onPress={toggleEphemeralSurfaceCollapsed}
            style={{
              minHeight: 44,
              minWidth: 44,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: muted, fontSize: 15, fontWeight: "700" }}>
              {surface.collapsed ? "▲" : "▼"}
            </Text>
          </Pressable>
          <Pressable
            testID="z0-ephemeral-surface-close"
            accessibilityRole="button"
            accessibilityLabel="Close ephemeral overlay"
            onPress={() => {
              dismissEphemeralSurface();
              if (ephemeralPaletteStore.get() !== null) {
                clearEphemeralPalette();
              }
            }}
            style={{
              minHeight: 44,
              minWidth: 44,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: foreground, fontSize: 16, fontWeight: "700" }}>✕</Text>
          </Pressable>
        </View>

        {!surface.collapsed ? (
          <EphemeralSurfaceWebView
            key={surface.id}
            surface={surface}
            htmlTheme={htmlTheme}
            cardBg={cardBg}
          />
        ) : null}
      </View>
    </View>
  );
}
