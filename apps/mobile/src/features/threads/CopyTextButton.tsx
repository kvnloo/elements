import * as Dialog from "../../components/ui/Dialog";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useGT } from "gt-react-native";
import { memo, useState } from "react";
import { Pressable, View, type ColorValue } from "react-native";

import { useDeadlinePassed } from "../../lib/clock";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";

const COPY_FEEDBACK_DURATION_MS = 1200;
const MIN_TOUCH_TARGET = 44;

export const CopyTextButton = memo(function CopyTextButton(props: {
  readonly accessibilityLabel: string;
  readonly text: string;
  readonly onCopy?: () => Promise<void>;
  /** Lets a long-press menu wrap the button (`Menu` injects it on Android). */
  readonly onLongPress?: () => void;
  readonly tintColor?: ColorValue;
  readonly copiedTintColor?: ColorValue;
  readonly backgroundColor?: ColorValue;
  readonly borderColor?: ColorValue;
  readonly iconSize?: number;
  readonly buttonSize?: number;
}) {
  const gt = useGT();
  const [copiedAtMs, setCopiedAtMs] = useState<number | null>(null);
  const feedbackEnded = useDeadlinePassed(
    copiedAtMs === null ? null : copiedAtMs + COPY_FEEDBACK_DURATION_MS,
  );
  const copied = copiedAtMs !== null && !feedbackEnded;
  const visualSize = props.buttonSize ?? 30;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? gt`Copied` : props.accessibilityLabel}
      disabled={props.text.length === 0}
      onLongPress={props.onLongPress}
      onPress={async () => {
        try {
          if (props.onCopy) await props.onCopy();
          else if (!(await tryCopyTextWithHaptic(props.text))) {
            Dialog.alert(gt`Could not copy`, gt`Try again.`);
            return;
          }
        } catch {
          Dialog.alert(gt`Could not copy`, gt`Try again.`);
          return;
        }
        setCopiedAtMs(Date.now());
      }}
      // The touch target is at least 44dp; the drawn button keeps its own, smaller size.
      style={({ pressed }) => ({
        width: Math.max(visualSize, MIN_TOUCH_TARGET),
        height: Math.max(visualSize, MIN_TOUCH_TARGET),
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.52 : 1,
      })}
    >
      <View
        style={{
          width: visualSize,
          height: visualSize,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 9,
          borderWidth: props.borderColor ? 1 : 0,
          borderColor: props.borderColor,
          backgroundColor: props.backgroundColor,
        }}
      >
        <SymbolView
          name={
            copied
              ? { ios: "checkmark", android: "check" }
              : { ios: "doc.on.doc", android: "content_copy" }
          }
          size={props.iconSize ?? 13}
          tintColor={copied ? (props.copiedTintColor ?? props.tintColor) : props.tintColor}
          tintColorClassName={props.tintColor ? undefined : "accent-foreground"}
          type="monochrome"
        />
      </View>
    </Pressable>
  );
});
