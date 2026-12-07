import { useState } from "react";

import { Z0LIVE_ENABLED } from "../flag";
import { useZ0VoiceFirst } from "../settings/z0UxPrefsStore";
import { resolveZeroKeyboardMode, type ZeroKeyboardInput } from "./attentionModel";

/**
 * Zero-keyboard composer state for `ThreadComposer`. Typing-first by default: the dock only
 * collapses behind `EXPO_PUBLIC_Z0LIVE` AND the opt-in Settings "Voice-first chat" toggle.
 * Once opted in, it expands for the typed fallback until the editor blurs empty.
 */
export function useZeroKeyboardComposer(
  input: Omit<ZeroKeyboardInput, "enabled" | "keyboardRequested">,
  focusEditor: () => void,
) {
  const [keyboardRequested, setKeyboardRequested] = useState(false);
  const voiceFirst = useZ0VoiceFirst();
  const mode = resolveZeroKeyboardMode({
    ...input,
    enabled: Z0LIVE_ENABLED && voiceFirst,
    keyboardRequested,
  });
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
