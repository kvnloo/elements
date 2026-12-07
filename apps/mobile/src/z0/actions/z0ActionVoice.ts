import { drivingInstruction, drivingMode } from "./drivingMode";
import { isZ0ActionId, runZ0Action, Z0_ACTIONS, Z0_ACTION_IDS } from "./z0Action";

const PREFIX = "z0_";

/** Realtime function tools for the call mint. The prefix keeps them from ever shadowing a broker builtin. */
export function z0ActionVoiceTools(): ReadonlyArray<Record<string, unknown>> {
  return Z0_ACTION_IDS.map((id) => ({
    type: "function",
    name: PREFIX + id,
    description: Z0_ACTIONS[id].description,
    parameters: {
      type: "object",
      properties: Z0_ACTIONS[id].properties,
      required: Z0_ACTIONS[id].required,
      additionalProperties: false,
    },
  }));
}

export const isZ0VoiceTool = (name: string): boolean =>
  name.startsWith(PREFIX) && isZ0ActionId(name.slice(PREFIX.length));

/** Runs a model tool call on the phone. The result goes straight back to the model as the tool output. */
export function runZ0VoiceTool(
  name: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const id = name.slice(PREFIX.length);
  if (!isZ0ActionId(id)) return { ok: false, say: "I don't have that control." };
  // The parsers forgive missing args for Click and Text (`/driving` means on), so voice must
  // match the declared schema first: a misnamed `enabled: false` would otherwise turn it on.
  const { properties, required } = Z0_ACTIONS[id];
  const keys = Object.keys(args);
  if (
    keys.some((key) => !Object.hasOwn(properties, key)) ||
    required.some((key) => !(key in args))
  ) {
    return {
      ok: false,
      error: { expected: Object.keys(properties), required, got: keys },
    };
  }
  const result = runZ0Action(id, args);
  // Driving mode also retunes the model: tell it how to talk from now on.
  return id === "set_driving_mode" && result.ok
    ? { ...result, instruction: drivingInstruction(drivingMode.get()) }
    : { ...result };
}
