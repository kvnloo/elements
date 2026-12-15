import { type ReactNode } from "react";
import { Linking, Pressable, Text, View, useColorScheme, type TextStyle } from "react-native";
import Animated, { FadeInDown, ReduceMotion } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { type AppBrand, type AppBrandId } from "@t3tools/z0-openui/app-connectors";
import { appCardTheme, type AppCardTheme } from "@t3tools/z0-openui/app-card-themes";
import { OCTICONS, type OcticonName } from "@t3tools/z0-openui/octicons";

import { MIN_TOUCH, legibleCardTheme } from "./appCardInk";
import { useOpenUiCardFontStyle } from "./useOpenUiCardFonts";

export const MONO = "monospace";

export type Weight = "regular" | "medium" | "bold";

export function useCardTheme(app: AppBrandId) {
  return legibleCardTheme(appCardTheme(app, useColorScheme() === "dark" ? "dark" : "light"));
}

/** Text in the card's app font and colour. */
export function T({
  theme,
  weight = "regular",
  size = 14,
  color,
  style,
  lines,
  children,
}: {
  theme: AppCardTheme;
  weight?: Weight;
  size?: number;
  color?: string;
  style?: TextStyle;
  lines?: number;
  children: ReactNode;
}) {
  const fontStyle = useOpenUiCardFontStyle(theme.font, weight);
  return (
    <Text
      numberOfLines={lines}
      style={[
        {
          ...fontStyle,
          fontSize: size,
          lineHeight: Math.round(size * 1.35),
          color: color ?? theme.onSurface,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export const ENTER = FadeInDown.duration(260).reduceMotion(ReduceMotion.System);

export function AppCard({
  theme,
  label,
  children,
}: {
  theme: AppCardTheme;
  label: string;
  children: ReactNode;
}) {
  return (
    <Animated.View
      entering={ENTER}
      accessibilityLabel={label}
      style={{
        overflow: "hidden",
        borderRadius: theme.radius,
        borderWidth: 1,
        borderColor: theme.outline,
        backgroundColor: theme.surface,
      }}
    >
      {children}
    </Animated.View>
  );
}

// The brand's monogram tile; T3 Code bundles no logos (packages/z0-openui/docs/openui-reports.md).
export function BrandTile({ brand }: { brand: AppBrand }) {
  return (
    <View
      style={{
        width: 24,
        height: 24,
        borderRadius: 6,
        backgroundColor: brand.color,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={{
          color: brand.onColor,
          fontSize: brand.mark.length > 1 ? 10 : 13,
          fontWeight: "700",
        }}
      >
        {brand.mark}
      </Text>
    </View>
  );
}

export function Octicon({
  icon,
  color,
  size = 16,
}: {
  icon: OcticonName;
  color: string;
  size?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      {OCTICONS[icon].map((d) => (
        <Path key={d} d={d} fill={color} />
      ))}
    </Svg>
  );
}

export function PillButton({
  theme,
  label,
  url,
  tone,
}: {
  theme: AppCardTheme;
  label: string;
  url: string;
  tone: "primary" | "container" | "outline";
}) {
  const fill =
    tone === "primary" ? theme.primary : tone === "container" ? theme.container : theme.surfaceAlt;
  const ink =
    tone === "primary"
      ? theme.onPrimary
      : tone === "container"
        ? theme.onContainer
        : theme.onSurface;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => void Linking.openURL(url)}
      style={({ pressed }) => ({
        minHeight: MIN_TOUCH,
        minWidth: MIN_TOUCH,
        paddingHorizontal: 14,
        borderRadius: 999,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: fill,
        borderWidth: tone === "outline" ? 1 : 0,
        borderColor: theme.outline,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <T theme={theme} weight="medium" size={13} color={ink}>
        {label}
      </T>
    </Pressable>
  );
}

export function Footer({ theme, children }: { theme: AppCardTheme; children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 8,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderTopWidth: 1,
        borderTopColor: theme.outline,
      }}
    >
      {children}
    </View>
  );
}
