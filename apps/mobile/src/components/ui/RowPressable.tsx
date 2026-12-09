import { use, type ComponentProps, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";

import { cn } from "../../lib/cn";
import { useHoverGesture } from "../../lib/useHoverGesture";
import { PagerGestureContext } from "../../z0/nav/pagerGestureContext";

export function RowPressable({
  children,
  className,
  interactionClassName = "bg-row-hover",
  interactionOpacity = 1,
  onPress,
  onLongPress,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "children"> & {
  readonly children: ReactNode;
  readonly interactionClassName?: string;
  readonly interactionOpacity?: number;
}) {
  const { hovered, hoverGesture } = useHoverGesture(props.disabled ?? false);
  const pagerSwiping = use(PagerGestureContext);
  return (
    <GestureDetector gesture={hoverGesture}>
      <Pressable
        {...props}
        onPress={
          onPress
            ? (event) => {
                if (pagerSwiping?.get()) return;
                onPress(event);
              }
            : undefined
        }
        onLongPress={
          onLongPress
            ? (event) => {
                if (pagerSwiping?.get()) return;
                onLongPress(event);
              }
            : undefined
        }
        className={cn("relative overflow-hidden", className)}
      >
        {() => (
          <>
            {/* Touch rows never hover, so mount the overlay only while hovered instead of
                keeping one invisible native view per row. */}
            {hovered && !props.disabled ? (
              <View
                pointerEvents="none"
                className={cn("absolute inset-0", interactionClassName)}
                style={{ opacity: interactionOpacity }}
              />
            ) : null}
            {children}
          </>
        )}
      </Pressable>
    </GestureDetector>
  );
}
