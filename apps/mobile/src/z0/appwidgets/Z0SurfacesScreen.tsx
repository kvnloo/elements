/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated surface; English-only. */
import { useEffect, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  Z0AppWidgetView,
  bindWidget,
  listWidgetProviders,
  openMiniApp,
  unbindWidget,
  windowState,
  type LaunchBounds,
  type MiniAppSurface,
  type WidgetProvider,
} from "../../../modules/z0-appwidgets";
import { AppText } from "../../components/ui/AppText";
import { PYWAL_PRESETS, parseDesktopColors } from "../glass/desktopColors";
import { subscribeDesktopColors } from "../glass/native-window-glass";
import { turboLane } from "../turboLane";
import { padStore } from "./padStore";
import { widgetPalette } from "./widgetPalette";

const FREEFORM: LaunchBounds = [80, 160, 880, 1100];
const SHOWN = 6;

function Action({ label, onPress }: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="min-h-[48px] justify-center rounded-[14px] border border-border bg-card-alt px-4"
    >
      <AppText className="text-base text-foreground">{label}</AppText>
    </Pressable>
  );
}

/**
 * `z0/surfaces`: one user-picked home-screen widget in a z0 frame, tinted from the Pywal palette;
 * the mini app as a bubble, adjacent window or freeform window; and the Turbo lane switch.
 */
export function Z0SurfacesScreen() {
  const insets = useSafeAreaInsets();
  const [providers] = useState(listWidgetProviders);
  const [query, setQuery] = useState("");
  const [bound, setBound] = useState<{ id: number; label: string } | null>(null);
  const [preset, setPreset] = useState(0);
  const [pushed, setPushed] = useState<Record<string, string> | null>(null);
  const [surface, setSurface] = useState<MiniAppSurface | "none">("none");
  const turbo = turboLane.useStore((on) => on);
  const pad = padStore.useStore((state) => state);
  const windows = windowState();

  // A palette pushed from the desktop (SET_COLORS) re-tints the widget as it arrives.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the native desktop-colors listener while mounted
  useEffect(
    () =>
      subscribeDesktopColors((json) => {
        try {
          const colors = parseDesktopColors(JSON.parse(json));
          if (colors) setPushed(widgetPalette(colors));
        } catch {
          // A malformed push keeps the current tint.
        }
      }),
    [],
  );

  const current = PYWAL_PRESETS[preset % PYWAL_PRESETS.length]!;
  const needle = query.trim().toLowerCase();
  const matches = providers.filter((p: WidgetProvider) =>
    `${p.label} ${p.provider}`.toLowerCase().includes(needle),
  );

  const add = async (provider: WidgetProvider) => {
    const id = await bindWidget(provider.provider);
    if (id !== null) setBound({ id, label: provider.label });
  };
  const remove = () => {
    if (bound) unbindWidget(bound.id);
    setBound(null);
  };

  return (
    <ScrollView
      className="flex-1 bg-background"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        paddingTop: insets.top + 12,
        paddingBottom: insets.bottom + 24,
        paddingHorizontal: 16,
        gap: 12,
      }}
    >
      <AppText className="font-t3-bold text-xl text-foreground">Surfaces</AppText>

      {bound && Z0AppWidgetView ? (
        <>
          <AppText className="text-sm text-foreground-secondary">
            {`Widget: ${bound.label} · Tint: ${pushed ? "desktop" : current.name}`}
          </AppText>
          <View className="overflow-hidden rounded-[20px] border border-border bg-card-alt p-2">
            <Z0AppWidgetView
              widgetId={bound.id}
              palette={pushed ?? widgetPalette(current.colors)}
              style={{ height: 180 }}
            />
          </View>
          <Action
            label="Re-tint widget"
            onPress={() => {
              setPushed(null);
              setPreset((index) => index + 1);
            }}
          />
          <Action label="Remove widget" onPress={remove} />
        </>
      ) : (
        <>
          <AppText className="text-sm text-foreground-secondary">
            {`Pick a widget (${matches.length} of ${providers.length})`}
          </AppText>
          <TextInput
            accessibilityLabel="Search widgets"
            value={query}
            onChangeText={setQuery}
            placeholder="Search widgets"
            placeholderTextColorClassName="accent-foreground-muted"
            autoCapitalize="none"
            className="min-h-[48px] rounded-[14px] border border-border bg-background px-4 text-base text-foreground"
          />
          {matches.slice(0, SHOWN).map((provider) => (
            <Action
              key={provider.provider}
              label={`Add ${provider.label}`}
              onPress={() => void add(provider)}
            />
          ))}
        </>
      )}

      <AppText className="text-sm text-foreground-secondary">
        {`Mini app: ${surface} · Desktop: ${windows.desktop ? "yes" : "no"} · Bubbles: ${windows.bubbles ? "on" : "off"}`}
      </AppText>
      <Action
        label="Pop out as bubble"
        onPress={() => setSurface(openMiniApp("z0 mini app", { bubble: true }) ?? "none")}
      />
      <Action
        label="Open beside"
        onPress={() => setSurface(openMiniApp("z0 mini app", { bubble: false }) ?? "none")}
      />
      <Action
        label="Open freeform"
        onPress={() =>
          setSurface(openMiniApp("z0 mini app", { bubble: false, bounds: FREEFORM }) ?? "none")
        }
      />
      <AppText className="text-sm text-foreground-secondary">
        {`Pad pointer: ${Math.round(pad.x)}, ${Math.round(pad.y)} · Taps: ${pad.taps} · Strokes: ${pad.strokes}`}
      </AppText>

      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: turbo }}
        onPress={() => turboLane.set((on) => !on)}
        className="min-h-[48px] justify-center rounded-[14px] border border-border bg-card-alt px-4"
      >
        <AppText className="text-base text-foreground">
          {`Turbo lane (vllm-sr): ${turbo ? "on" : "off"}`}
        </AppText>
      </Pressable>
    </ScrollView>
  );
}
