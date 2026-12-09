import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useRef } from "react";
import {
  voiceInputBlocksSubmission,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import type { DictationAvailability } from "../../z0/gestures/micButtonLogic";
import { probeLocalVoiceTranscriber, useGlobalVoiceInput } from "./VoiceInputProvider";
import { createVoiceInputTarget } from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  readonly readDraftMessage: () => string | null;
  readonly selection: ComposerEditorSelection;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
}) {
  const global = useGlobalVoiceInput();
  const { session } = global;
  const latestInput = useRef(input);
  // oxlint-disable-next-line react/refs -- Transcription finishes asynchronously and must reach the composer's current selection setter, not the one captured at start.
  latestInput.current = input;
  const mounted = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount so async transcription results skip a composer that has unmounted
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      const ownerKey = input.ownerKey;
      if (!ownerKey || input.hidden) return;
      session.setOwnerFocused(ownerKey, true);
      return () => session.setOwnerFocused(ownerKey, false);
    }, [input.hidden, input.ownerKey, session]),
  );

  // Another composer owning the mic makes dictation unavailable here, whatever the probe said.
  const ownsOrIdle = !global.isBusy || global.ownerKey === input.ownerKey;
  const dictationAvailability: DictationAvailability = !ownsOrIdle
    ? "unavailable"
    : (global.dictationAvailability ?? (global.isAvailable ? "available" : "unavailable"));
  const availabilityRef = useRef(dictationAvailability);
  // oxlint-disable-next-line react/refs -- start must read the latest availability, not the render it was created in.
  availabilityRef.current = dictationAvailability;

  const start = useCallback(() => {
    const captured = latestInput.current;
    if (!captured.ownerKey || captured.disabled) return;
    const ownerKey = captured.ownerKey;
    const begin = () =>
      void session.start({
        ...createVoiceInputTarget(
          ownerKey,
          captured.readDraftMessage,
          (text, selection) => {
            captured.onChangeDraftMessage(text);
            if (mounted.current && latestInput.current.ownerKey === ownerKey) {
              latestInput.current.onChangeSelection(selection);
            }
          },
          captured.selection,
        ),
        label: captured.label,
      });
    // The mic icon renders optimistically while the first probe is "checking"; hold the tap until
    // it settles instead of failing with "not available".
    if (availabilityRef.current === "checking") {
      void probeLocalVoiceTranscriber().then(begin, begin);
      return;
    }
    begin();
  }, [session]);
  const state = global.ownerKey === input.ownerKey ? global.state : IDLE_STATE;
  const isBusy = voiceInputBlocksSubmission(state);
  return {
    isAvailable: global.isAvailable && ownsOrIdle,
    dictationAvailability,
    state,
    audioLevels: global.audioLevels,
    elapsedSeconds: global.elapsedSeconds,
    isBusy,
    freezesEditor: isBusy,
    blocksSubmission: isBusy,
    start,
    stop: global.stop,
    cancel: global.cancel,
  };
}
