import { LANES_KIT_HTML } from "./vendor/lanes-kit/kit-html.generated";
import type { LANES_KIT_ORBS, LANES_KIT_THEMES } from "./vendor/lanes-kit/options.generated";
import type { VoiceLanesFrame } from "./voice-lanes";

export type KitOrb = (typeof LANES_KIT_ORBS)[number];
export type KitTheme = (typeof LANES_KIT_THEMES)[number];

export interface LanesSurfaceProps {
  readonly orb: KitOrb;
  readonly theme: KitTheme;
  readonly reduce: boolean;
  readonly frame: VoiceLanesFrame;
  readonly onFailure: () => void;
}

const json = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

export function lanesHtml(orb: KitOrb, theme: KitTheme, reduce: boolean, expanded = false): string {
  return LANES_KIT_HTML.head + json({ orb, theme, reduce, expanded }) + LANES_KIT_HTML.tail;
}

export function lanesMessage(frame: VoiceLanesFrame) {
  return { kind: "dash.voice.lanes", frame } as const;
}

export function lanesInjection(message: ReturnType<typeof lanesMessage>): string {
  return `window.dashVoiceLanesReceive?.(${json(message)});true;`;
}
