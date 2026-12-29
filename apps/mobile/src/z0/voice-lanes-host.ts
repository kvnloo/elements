import { LANES_KIT_HTML } from "./vendor/lanes-kit/kit-html.generated";
import type { LANES_KIT_ORBS, LANES_KIT_THEMES } from "./vendor/lanes-kit/options.generated";
import type { VoiceLanesFrame } from "./voice-lanes";
import { LANES_CANVAS_RUNTIME_SCRIPT, LANES_HOST_STYLE } from "./voice-lanes-canvas";

export type KitOrb = (typeof LANES_KIT_ORBS)[number];
export type KitTheme = (typeof LANES_KIT_THEMES)[number];

export interface LanesSurfaceProps {
  readonly orb: KitOrb;
  readonly theme: KitTheme;
  readonly reduce: boolean;
  readonly frame: VoiceLanesFrame;
  readonly onFailure: () => void;
}

/** Exceeds every mobile display refresh rate (60-240 Hz) so lanes-kit draws on every rAF vsync. */
export const LANES_KIT_UNCAPPED_FPS = 1000;

const json = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

export function uncapLanesKitTail(tail: string): string {
  const next = tail.replaceAll("{fps:60,", `{fps:${LANES_KIT_UNCAPPED_FPS},`);
  if (next === tail) {
    throw new Error("Expected lanes-kit bundle to contain {fps:60, loop throttle");
  }
  return next;
}

export function lanesHtml(orb: KitOrb, theme: KitTheme, reduce: boolean, expanded = false): string {
  const head = LANES_KIT_HTML.head.replace("</head>", `<style>${LANES_HOST_STYLE}</style></head>`);
  const tail = uncapLanesKitTail(LANES_KIT_HTML.tail).replace(
    "<script>",
    `<script>${LANES_CANVAS_RUNTIME_SCRIPT}</script><script>`,
  );
  return head + json({ orb, theme, reduce, expanded }) + tail;
}

export function lanesMessage(frame: VoiceLanesFrame) {
  return { kind: "dash.voice.lanes", frame } as const;
}

export function lanesInjection(message: ReturnType<typeof lanesMessage>): string {
  return `window.dashVoiceLanesReceive?.(${json(message)});true;`;
}
