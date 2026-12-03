import { memo, useMemo } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { orbDotCount, orbMotion, orbPixels, type OrbPhase, type OrbSize } from "./orb-phase";
import { useAmbientRunning, useOrbClock } from "./OrbMotion";

/** Static dot geometry, compositor transforms only: no picture recording or React frame loop. */
export const AgentOrb = memo(function AgentOrb({
  phase,
  size = 64,
  label,
  color = "#ffffff",
}: {
  phase: OrbPhase;
  size?: OrbSize;
  label?: string;
  color?: string;
}) {
  const clock = useOrbClock();
  const ambientRunning = useAmbientRunning();
  const m = orbMotion(phase);
  const running = ambientRunning && m.animated;
  const px = orbPixels(size);
  const n = orbDotCount(size);
  const dots = useMemo(
    () =>
      Array.from({ length: n }, (_, i) => {
        // Fibonacci sphere: a monochrome, depth-weighted dotted silhouette.
        const y = 1 - (2 * (i + 0.5)) / n;
        const r = Math.sqrt(1 - y * y);
        const a = i * 2.3999632297;
        const z = Math.sin(a) * r;
        const dot = n >= 160 ? 0.4 : 0.55;
        return {
          x: 32 + Math.cos(a) * r * m.radiusX,
          y: 32 + y * m.radiusY,
          r: dot + (z + 1) * 0.35,
          opacity: 0.2 + (z + 1) * 0.35,
        };
      }),
    [n, m.radiusX, m.radiusY],
  );
  const paths = useMemo(
    () =>
      [0, 1, 2, 3].map((band) => ({
        band,
        d: dots
          .filter((dot) => Math.min(3, Math.floor(dot.opacity * 4)) === band)
          .map(
            (dot) =>
              `M${dot.x - dot.r},${dot.y}a${dot.r},${dot.r} 0 1,0 ${dot.r * 2},0a${dot.r},${dot.r} 0 1,0 ${-dot.r * 2},0`,
          )
          .join(" "),
      })),
    [dots],
  );
  const { spin, base, amp, beats, wave } = m;
  const motion = useAnimatedStyle(() => {
    const p = running && clock ? clock.value : 0;
    // Mirrors orbFrame() in orb-phase.ts, which is unit-tested.
    const w =
      wave === "abs" ? Math.abs(Math.sin(p * Math.PI * beats)) : Math.cos(p * Math.PI * 2 * beats);
    return {
      transform: [{ perspective: 1000 }, { rotate: `${p * spin}deg` }, { scale: base + amp * w }],
    };
  });
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={label ?? phase}
      testID="z0-agent-orb"
      style={{ alignItems: "center", opacity: m.opacity }}
    >
      <Animated.View
        renderToHardwareTextureAndroid
        style={[{ width: px, height: px, borderRadius: px }, motion]}
      >
        <Svg width="100%" height="100%" viewBox="0 0 64 64">
          {paths.map(({ band, d }) => (
            <Path key={band} d={d} opacity={(band + 0.5) / 4} fill={color} />
          ))}
        </Svg>
      </Animated.View>
    </View>
  );
});
