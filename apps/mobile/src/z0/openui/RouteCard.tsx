/* oxlint-disable t3code/no-untranslated-copy -- fork-owned OpenUI ephemeral-cards surface (PR #81); written before these staging rules landed, English-only until it graduates. */
import { memo, useState } from "react";
import { Pressable, View, useColorScheme } from "react-native";
import Svg, { Circle, G, Path, Rect, Image as SvgImage } from "react-native-svg";
import { z } from "zod/v4";
import { APP_BRANDS } from "@t3tools/z0-openui/app-connectors";
import { MAP_PAINT, appCardTheme, projectPath } from "@t3tools/z0-openui/app-card-themes";

import { MIN_TOUCH, legibleCardTheme } from "./appCardInk";
import { T, AppCard, BrandTile, PillButton, Footer } from "./appCardParts";
import type { routeProps } from "./appCardProps";

const MODE_LABEL = {
  drive: "Driving",
  walk: "Walking",
  transit: "Transit",
  bike: "Cycling",
} as const;
const MAPS_MODE = {
  drive: "driving",
  walk: "walking",
  transit: "transit",
  bike: "bicycling",
} as const;
const STEP_BUTTON = {
  minWidth: MIN_TOUCH,
  minHeight: MIN_TOUCH,
  alignItems: "center",
  justifyContent: "center",
} as const;
const MAP_W = 400;
const MAP_H = 200;

/** The tool's route over the tool's basemap, in Google's map colours. Only real geometry. */
function RouteMap({
  path,
  map,
  scheme,
}: {
  path: ReadonlyArray<readonly [number, number]>;
  map: z.infer<typeof routeProps>["map"];
  scheme: "light" | "dark";
}) {
  const paint = MAP_PAINT[scheme];
  const { points, d } = projectPath(path, MAP_W, MAP_H, 22, map?.bounds);
  const start = points[0]!;
  const end = points.at(-1)!;
  return (
    <View style={{ aspectRatio: MAP_W / MAP_H, backgroundColor: paint.land }}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${MAP_W} ${MAP_H}`}>
        {map ? (
          <SvgImage
            href={{ uri: map.image }}
            width={MAP_W}
            height={MAP_H}
            preserveAspectRatio="none"
          />
        ) : null}
        {/* Basemaps come light; dark mode dims them under Google's night land colour. */}
        {map && scheme === "dark" ? (
          <Rect width={MAP_W} height={MAP_H} fill={paint.land} opacity={0.6} />
        ) : null}
        <Path
          d={d}
          fill="none"
          stroke={paint.routeCasing}
          strokeWidth={7}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d={d}
          fill="none"
          stroke={paint.route}
          strokeWidth={4.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Circle
          cx={start[0]}
          cy={start[1]}
          r={5.5}
          fill={paint.startFill}
          stroke={paint.ink}
          strokeWidth={2.5}
        />
        <G x={end[0]} y={end[1]}>
          <Path d="M0 0c-7-9-10-13-10-18a10 10 0 0 1 20 0c0 5-3 9-10 18z" fill={paint.pin} />
          <Circle cy={-18} r={3.6} fill={paint.pinCore} />
        </G>
      </Svg>
    </View>
  );
}

/** Google Maps' directions panel: travel time in traffic green, the route, then one step at a time. */
export const RouteCard = memo(function RouteCard({ props }: { props: z.infer<typeof routeProps> }) {
  const brand = APP_BRANDS["google-maps"];
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const theme = legibleCardTheme(appCardTheme("google-maps", scheme));
  const total = props.steps.length;
  const [step, setStep] = useState(() =>
    Math.min(Math.max(props.initialStep ?? 0, 0), Math.max(total - 1, 0)),
  );
  const query = `origin=${encodeURIComponent(props.origin)}&destination=${encodeURIComponent(props.destination)}&travelmode=${MAPS_MODE[props.mode]}`;
  return (
    <AppCard theme={theme} label={`Directions from ${props.origin} to ${props.destination}`}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 14,
          paddingTop: 14,
        }}
      >
        <BrandTile brand={brand} />
        <T theme={theme} weight="medium" size={14} lines={1} style={{ flex: 1 }}>
          {`${props.origin} → ${props.destination}`}
        </T>
      </View>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: 12,
          rowGap: 4,
          paddingHorizontal: 14,
          paddingVertical: 10,
        }}
      >
        <View
          style={{
            height: 32,
            paddingHorizontal: 12,
            borderRadius: 999,
            justifyContent: "center",
            backgroundColor: theme.container,
          }}
        >
          <T theme={theme} weight="medium" size={13} color={theme.onContainer}>
            {MODE_LABEL[props.mode]}
          </T>
        </View>
        <T
          theme={theme}
          weight="medium"
          size={20}
          color={theme.success}
        >{`${props.minutes} min`}</T>
        <T theme={theme} size={14} color={theme.muted} lines={1}>
          {`${props.distance}${props.via ? ` · via ${props.via}` : ""}`}
        </T>
      </View>
      {props.path ? (
        <RouteMap path={props.path} map={props.map ?? undefined} scheme={scheme} />
      ) : null}
      {total ? (
        <View
          style={{
            margin: 12,
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            columnGap: 12,
            rowGap: 8,
            padding: 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: theme.outline,
            backgroundColor: theme.surfaceAlt,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              flexGrow: 1,
              flexShrink: 1,
              minWidth: 180,
            }}
          >
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: theme.primary,
              }}
            >
              <T theme={theme} weight="medium" size={12} color={theme.onPrimary}>
                {step + 1}
              </T>
            </View>
            <T theme={theme} size={14} style={{ flex: 1 }}>
              {props.steps[step]}
            </T>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous step"
              disabled={step === 0}
              onPress={() => setStep(step - 1)}
              style={{ opacity: step === 0 ? 0.35 : 1, ...STEP_BUTTON }}
            >
              <T theme={theme} size={18} color={theme.muted}>
                ‹
              </T>
            </Pressable>
            <T theme={theme} size={12} color={theme.muted}>{`${step + 1} / ${total}`}</T>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next step"
              disabled={step === total - 1}
              onPress={() => setStep(step + 1)}
              style={{ opacity: step === total - 1 ? 0.35 : 1, ...STEP_BUTTON }}
            >
              <T theme={theme} size={18} color={theme.muted}>
                ›
              </T>
            </Pressable>
          </View>
        </View>
      ) : null}
      <Footer theme={theme}>
        <PillButton
          theme={theme}
          label="Open in Maps"
          tone="container"
          url={`https://www.google.com/maps/dir/?api=1&${query}`}
        />
        <PillButton
          theme={theme}
          label="Start"
          tone="primary"
          url={`https://www.google.com/maps/dir/?api=1&${query}&dir_action=navigate`}
        />
      </Footer>
    </AppCard>
  );
});
