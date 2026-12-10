/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until graduation. */
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import {
  buildRippleBoardUrl,
  clearRippleUrl,
  displayRippleOrigin,
  loadRippleUrl,
  saveRippleUrl,
  type ParsedRippleUrl,
  type RippleBoard,
} from "./rippleConfig";

const BOARDS: ReadonlyArray<{ readonly id: RippleBoard; readonly label: string }> = [
  { id: "hq", label: "HQ" },
  { id: "taku", label: "Orbitals" },
  { id: "room", label: "Room" },
];

export function Z0RippleScreen(_props: StaticScreenProps<undefined>) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const webRef = useRef<WebView<object>>(null);
  const [saved, setSaved] = useState<ParsedRippleUrl | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [board, setBoard] = useState<RippleBoard>("hq");
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted Ripple URL from SecureStore on mount.
  useEffect(() => {
    let active = true;
    void loadRippleUrl()
      .then((parsed) => {
        if (!active) return;
        setSaved(parsed);
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (raw: string) => {
    const parsed = await saveRippleUrl(raw);
    if (!parsed) {
      setError("Paste a valid https:// Ripple URL (or loopback http://127.0.0.1)");
      return;
    }
    setSaved(parsed);
    setInput("");
    setEditing(false);
    setError(null);
  };

  const handlePaste = async () => {
    const clip = await Clipboard.getStringAsync().catch(() => "");
    if (!clip.trim()) {
      setError("Clipboard is empty");
      return;
    }
    setInput(clip);
    await handleSave(clip);
  };

  const handleClear = async () => {
    await clearRippleUrl();
    setSaved(null);
    setEditing(false);
    setError(null);
  };

  const activeUrl = saved ? buildRippleBoardUrl(saved, board) : null;
  const showSetup = loaded && (!saved || editing);

  return (
    <View
      className="flex-1 bg-screen"
      style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
    >
      <View className="flex-row items-center justify-between gap-2 border-b border-border bg-card-alt px-3 py-2">
        <View className="flex-row items-center gap-2">
          {navigation.canGoBack() ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={() => navigation.goBack()}
              className="min-h-[44px] min-w-11 items-center justify-center rounded-[12px] border border-border bg-background px-3"
            >
              <Text className="text-sm font-semibold text-foreground">Back</Text>
            </Pressable>
          ) : null}
          <View className="flex-row items-center gap-1 rounded-[12px] border border-border bg-background p-1">
            {BOARDS.map((item) => {
              const selected = board === item.id;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => setBoard(item.id)}
                  className={
                    selected
                      ? "min-h-[44px] justify-center rounded-[9px] bg-card-alt px-3"
                      : "min-h-[44px] justify-center rounded-[9px] px-3"
                  }
                >
                  <Text
                    className={
                      selected
                        ? "text-xs font-semibold text-foreground"
                        : "text-xs text-foreground-secondary"
                    }
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View className="flex-row items-center gap-1.5">
          {saved ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reload Ripple"
              onPress={() => webRef.current?.reload()}
              className="min-h-[44px] min-w-11 items-center justify-center rounded-[12px] border border-border bg-background px-3"
            >
              <Text className="text-xs font-semibold text-foreground">Reload</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Configure Ripple URL"
            onPress={() => {
              setEditing((prev) => !prev);
              setError(null);
            }}
            className="min-h-[44px] items-center justify-center rounded-[12px] border border-border bg-background px-3"
          >
            <Text className="text-xs font-semibold text-foreground">
              {editing ? "Done" : "Link"}
            </Text>
          </Pressable>
        </View>
      </View>

      {showSetup ? (
        <View className="gap-3 border-b border-border bg-card-alt p-4">
          <Text className="text-base font-semibold text-foreground">
            {saved ? `Connected: ${displayRippleOrigin(saved)}` : "Connect Ripple Canvas"}
          </Text>
          <Text className="text-xs text-foreground-secondary">
            Paste your Studio Ripple URL (including the #t= token) to mount HQ, Taku Orbitals, and
            the Room inside Elements.
          </Text>
          <AppTextInput
            value={input}
            onChangeText={setInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://studio.<tailnet>.ts.net:43290/?mode=desk&board=hq#t=…"
            className="min-h-[44px] rounded-[12px] border border-border bg-background px-3 text-sm text-foreground"
          />
          <View className="flex-row flex-wrap gap-2">
            <Pressable
              accessibilityRole="button"
              onPress={() => void handlePaste()}
              className="min-h-[44px] justify-center rounded-[12px] border border-border bg-background px-4"
            >
              <Text className="text-sm font-semibold text-foreground">Paste & Connect</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void handleSave(input)}
              className="min-h-[44px] justify-center rounded-[12px] border border-border bg-background px-4"
            >
              <Text className="text-sm font-semibold text-foreground">Save</Text>
            </Pressable>
            {saved ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleClear()}
                className="min-h-[44px] justify-center rounded-[12px] border border-border bg-background px-4"
              >
                <Text className="text-sm font-semibold text-destructive-foreground">Clear</Text>
              </Pressable>
            ) : null}
          </View>
          {error ? <Text className="text-xs text-destructive-foreground">{error}</Text> : null}
        </View>
      ) : null}

      {activeUrl && saved ? (
        <WebView
          ref={webRef}
          source={{ uri: activeUrl }}
          originWhitelist={["https://*", "http://localhost*", "http://127.0.0.1*"]}
          onShouldStartLoadWithRequest={(req) =>
            req.url === "about:blank" || req.url.startsWith(saved.origin)
          }
          javaScriptEnabled
          domStorageEnabled
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          mixedContentMode="never"
          setSupportMultipleWindows={false}
          style={{ flex: 1, backgroundColor: "transparent" }}
        />
      ) : loaded ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-sm text-foreground-secondary">
            No Ripple URL configured yet. Tap Paste &amp; Connect above to load your spatial canvas.
          </Text>
        </View>
      ) : null}
    </View>
  );
}
