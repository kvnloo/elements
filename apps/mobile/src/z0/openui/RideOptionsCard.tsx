/* oxlint-disable t3code/no-untranslated-copy -- fork-owned OpenUI ephemeral-cards surface (PR #81); written before these staging rules landed, English-only until it graduates. */
import { Image } from "expo-image";
import { memo, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { z } from "zod/v4";
import { APP_BRANDS } from "@t3tools/z0-openui/app-connectors";
import {
  carClass,
  cheapestRide,
  rideReadout,
  type CarClass,
} from "@t3tools/z0-openui/openui-app-cards";

import { T, AppCard, BrandTile, useCardTheme } from "./appCardParts";
import type { rideOptionsProps } from "./appCardProps";

const CARS: Record<CarClass, number> = {
  x: require("../../../assets/app-cards/car-x.webp"),
  comfort: require("../../../assets/app-cards/car-comfort.webp"),
  xl: require("../../../assets/app-cards/car-xl.webp"),
  black: require("../../../assets/app-cards/car-black.webp"),
};
const RIDE_LINKS = { uber: "https://m.uber.com/", lyft: "https://ride.lyft.com/" } as const;

/** Uber's product picker: vehicle renders, a grey selected row with a black outline, one black button. */
export const RideOptionsCard = memo(function RideOptionsCard({
  props,
}: {
  props: z.infer<typeof rideOptionsProps>;
}) {
  const brand = APP_BRANDS[props.app];
  const theme = useCardTheme(props.app);
  const best = cheapestRide(props.options);
  const [selected, setSelected] = useState(() =>
    Math.max(
      0,
      props.options.findIndex((option) => option.name === best),
    ),
  );
  const chosen = props.options[selected] ?? props.options[0]!;
  return (
    <AppCard
      theme={theme}
      label={`${brand.name} ride options from ${props.pickup} to ${props.dropoff}`}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          padding: 14,
          paddingBottom: 8,
        }}
      >
        <BrandTile brand={brand} />
        <View style={{ flex: 1 }}>
          <T theme={theme} weight="bold" size={17} lines={1} style={{ letterSpacing: -0.3 }}>
            {`Ride to ${props.dropoff}`}
          </T>
          <T theme={theme} size={12} color={theme.muted} lines={1}>
            {`from ${props.pickup}`}
          </T>
        </View>
      </View>
      <View style={{ paddingHorizontal: 8 }}>
        {props.options.map((option, index) => {
          const active = selected === index;
          return (
            <Pressable
              key={option.name}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={rideReadout(option)}
              onPress={() => setSelected(index)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                minHeight: 64,
                paddingVertical: 8,
                paddingRight: 12,
                borderRadius: 12,
                borderWidth: 2,
                borderColor: active ? theme.onSurface : "transparent",
                backgroundColor: active ? theme.surfaceAlt : "transparent",
              }}
            >
              <Image
                source={CARS[carClass(option.name)]}
                style={{ width: 72, height: 44 }}
                contentFit="contain"
              />
              <View style={{ flex: 1 }}>
                <T theme={theme} weight="medium" size={16}>
                  {option.name}
                </T>
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    alignItems: "center",
                    columnGap: 6,
                  }}
                >
                  <T theme={theme} weight="medium" size={12}>{`👤 ${option.seats}`}</T>
                  {option.name === best ? (
                    <T theme={theme} weight="medium" size={11} color={theme.success}>
                      Cheapest
                    </T>
                  ) : null}
                </View>
                <T theme={theme} size={13} color={theme.muted} lines={1}>
                  {`${option.arrival ? `${option.arrival} · ` : ""}${option.minutes} min away`}
                </T>
              </View>
              <T theme={theme} weight="medium" size={16} style={{ flexShrink: 0 }}>
                {option.price}
              </T>
            </Pressable>
          );
        })}
      </View>
      <View style={{ padding: 14, paddingTop: 8, gap: 8 }}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Choose ${chosen.name}`}
          onPress={() => void Linking.openURL(RIDE_LINKS[props.app])}
          style={({ pressed }) => ({
            height: 48,
            borderRadius: 8,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.primary,
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <T theme={theme} weight="medium" size={16} color={theme.onPrimary}>
            {`Choose ${chosen.name}`}
          </T>
        </Pressable>
        <T theme={theme} size={12} color={theme.muted} style={{ textAlign: "center" }}>
          {`Opens ${brand.name} to confirm. Nothing is booked from here.`}
        </T>
      </View>
    </AppCard>
  );
});
