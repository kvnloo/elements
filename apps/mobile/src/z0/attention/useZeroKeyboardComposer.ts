import { useState } from "react";

import { Z0LIVE_ENABLED } from "../flag";
import { resolveZeroKeyboardMode, type ZeroKeyboardInput } from "./attentionModel";

/**
 * Zero-keyboard composer state for `ThreadComposer`: collapsed to the orb dock behind
 * `EXPO_PUBLIC_Z0LIVE`, expanded for the rare typed fallback until the editor blurs empty.
 */
export function useZeroKeyboardComposer(
  input: Omit<ZeroKeyboardInput, "enabled" | "keyboardRequested">,
  focusEditor: () => void,
) {
  const [keyboardRequested, setKeyboardRequested] = useState(false);
  const mode = resolveZeroKeyboardMode({ ...input, enabled: Z0LIVE_ENABLED, keyboardRequested });
  return {
    collapsed: mode === "collapsed",
    requestKeyboard: () => {
      setKeyboardRequested(true);
      // The editor is display:none while collapsed; focus once it is laid out again.
      requestAnimationFrame(focusEditor);
    },
    onEditorBlur: () => setKeyboardRequested(false),
  };
}
