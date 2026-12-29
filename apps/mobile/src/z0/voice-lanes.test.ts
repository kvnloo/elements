/* oxlint-disable t3code/no-mock-soup-in-tests -- unit test stubbing Expo/React Native native modules in Node Vitest. */
import * as SecureStore from "expo-secure-store";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));

import type { VoiceState } from "./continuous-voice";
import { DEFAULT_ORB_STYLE, loadOrbStyle, saveOrbStyle } from "./orb-style";
import { LANES_KIT_HTML } from "./vendor/lanes-kit/kit-html.generated";
import { LANES_KIT_ORBS, LANES_KIT_THEMES } from "./vendor/lanes-kit/options.generated";
import { voiceLanesFrame } from "./voice-lanes";
import { LANES_CANVAS_RUNTIME_SCRIPT, LANES_HOST_STYLE } from "./voice-lanes-canvas";
import {
  LANES_KIT_UNCAPPED_FPS,
  lanesHtml,
  lanesInjection,
  lanesMessage,
  uncapLanesKitTail,
} from "./voice-lanes-host";
import { parseBrokerLaneStatus, type Z0LiveLanes } from "./z0live-lanes";

const voice: VoiceState = {
  phase: "thinking",
  muted: false,
  lines: [],
  routes: [
    { lane: "fast", ms: 250 },
    { lane: "unknown", ms: 400 },
  ],
};
const sample: Z0LiveLanes = {
  sessionId: "call-a",
  updated: 100,
  now: 100,
  lanes: [
    { id: "fast", name: "Fast", model: "gpt-mini", since: 99, status: "working" },
    { id: "small", name: "Small", since: 98, status: "error" },
  ],
};

describe("voiceLanesFrame", () => {
  it("only the local call's matching projection can add in-progress lanes", () => {
    expect(voiceLanesFrame(voice, "call-b", sample).board.lanes).toEqual({ fast: "answered" });
    expect(voiceLanesFrame(voice, "call-a", sample).board.lanes).toEqual({
      fast: "thinking",
      small: "failed",
    });
    expect(voiceLanesFrame({ ...voice, routes: [] }).board.lanes).toEqual({});
  });

  it("maps hearing to listening and carries no transcript to the visualizer", () => {
    const frame = voiceLanesFrame(
      { ...voice, phase: "hearing", lines: [{ role: "user", text: "private transcript" }] },
      "call-a",
      sample,
    );
    expect(frame.call).toBe("listening");
    expect(JSON.stringify(frame)).not.toContain("private transcript");
  });

  it("muted or errored calls render idle", () => {
    expect(voiceLanesFrame({ ...voice, muted: true }).call).toBe("idle");
    expect(voiceLanesFrame({ ...voice, phase: "error" }).call).toBe("idle");
  });
});

describe("parseBrokerLaneStatus", () => {
  it("maps broker lane states and handoffs while ignoring empty sessions", () => {
    expect(parseBrokerLaneStatus(null)).toBeNull();
    expect(parseBrokerLaneStatus({ session_id: null, lanes: [] })).toBeNull();
    const parsed = parseBrokerLaneStatus({
      session_id: "call-1",
      at: 200,
      active_at: 199,
      lanes: [
        { id: "fast", role: "Fast", resolved: "gpt-mini", state: "thinking" },
        { id: "deep", role: "Deep", state: "verified", entry: { text: "checked" } },
        { id: "bad", role: "Bad", state: "dead", error: "timeout" },
      ],
    });
    expect(parsed).toEqual({
      sessionId: "call-1",
      updated: 199,
      now: 200,
      lanes: [
        { id: "fast", name: "Fast", model: "gpt-mini", status: "working", since: 199 },
        {
          id: "deep",
          name: "Deep",
          status: "idle",
          since: 199,
          handoff: { summary: "verified", result: "checked", at: 199 },
        },
        { id: "bad", name: "Bad", status: "error", step: "timeout", since: 199 },
      ],
    });
  });
});

describe("lanes-kit host", () => {
  it("embeds config safely and persists normalized orb styles via SecureStore", async () => {
    expect(DEFAULT_ORB_STYLE).toEqual({ orb: "jarvis-orb", theme: "jarvis" });
    vi.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(
      JSON.stringify({ orb: "unknown", theme: "ice" }),
    );
    await expect(loadOrbStyle()).resolves.toEqual(DEFAULT_ORB_STYLE);

    vi.mocked(SecureStore.setItemAsync).mockResolvedValueOnce(undefined);
    await saveOrbStyle({ orb: "ice-orb", theme: "dash" });
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      "t3code.z0live.orb.v1",
      JSON.stringify({ orb: "ice-orb", theme: "dash" }),
    );

    const html = lanesHtml("jarvis-orb", "jarvis", false);
    expect(html).toContain('"orb":"jarvis-orb"');
    expect(html).toContain('"theme":"jarvis"');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain(LANES_HOST_STYLE);
    expect(html).toContain("__z0OrbMetrics");
    expect(html).toContain(`{fps:${LANES_KIT_UNCAPPED_FPS},`);
    expect(html).not.toContain("{fps:60,");
    expect(() => uncapLanesKitTail("no loop config here")).toThrow();

    const injected = lanesInjection(lanesMessage(voiceLanesFrame(voice, "call-a", sample)));
    expect(injected).toContain("window.dashVoiceLanesReceive?.(");
  });
});

function createCanvasHarness(expanded = false) {
  let saveCalls = 0;
  let restoreCalls = 0;
  let clearCalls = 0;
  let drawCalls = 0;
  let gradCalls = 0;
  let currentDash: number[] = [];

  const ctx = {
    globalAlpha: 1,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    setTransform: vi.fn(),
    clearRect: () => {
      clearCalls += 1;
    },
    save: () => {
      saveCalls += 1;
    },
    restore: () => {
      restoreCalls += 1;
    },
    translate: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fill: () => {
      drawCalls += 1;
    },
    stroke: () => {
      drawCalls += 1;
    },
    setLineDash: (dash: number[]) => {
      currentDash = dash;
    },
    createLinearGradient: () => {
      gradCalls += 1;
      return { addColorStop: vi.fn() };
    },
    createRadialGradient: () => {
      gradCalls += 1;
      return { addColorStop: vi.fn() };
    },
  };

  class FakePath2D {
    readonly d: string;
    constructor(d: string) {
      this.d = d;
    }
  }

  let nativeHtml = "";
  const nativeProto: Record<string, unknown> = {};
  Object.defineProperty(nativeProto, "innerHTML", {
    configurable: true,
    get: () => nativeHtml,
    set: (next: string) => {
      nativeHtml = next;
    },
  });

  const canvasEl = {
    width: 0,
    height: 0,
    parentNode: null as unknown,
    attrs: new Map<string, string>(),
    setAttribute(name: string, value: string) {
      this.attrs.set(name, value);
    },
    removeAttribute(name: string) {
      this.attrs.delete(name);
    },
    getContext: (kind: string) => (kind === "2d" ? ctx : null),
  };

  const root = Object.create(nativeProto) as {
    innerHTML: string;
    appendChild(child: typeof canvasEl): void;
    removeChild(child: typeof canvasEl): void;
  };
  root.appendChild = (child) => {
    child.parentNode = root;
  };
  root.removeChild = (child) => {
    if (child.parentNode === root) child.parentNode = null;
  };

  const optEl = { textContent: JSON.stringify({ orb: "jarvis-orb", theme: "jarvis", expanded }) };
  const fakeWindow: Record<string, unknown> = { devicePixelRatio: 3 };
  const fakeDocument = {
    getElementById: (id: string) =>
      id === "dash-lanes" ? root : id === "dash-lanes-options" ? optEl : null,
    createElement: (tag: string) => (tag === "canvas" ? canvasEl : null),
  };

  let nowMs = 1000;
  const runner = new Function(
    "window",
    "document",
    "Element",
    "Path2D",
    "performance",
    LANES_CANVAS_RUNTIME_SCRIPT,
  );
  runner(fakeWindow, fakeDocument, { prototype: nativeProto }, FakePath2D, { now: () => nowMs });

  return {
    root,
    canvasEl,
    advanceBy: (deltaMs: number) => {
      nowMs += deltaMs;
    },
    metrics: fakeWindow.__z0OrbMetrics as () => {
      renderer: string;
      frames: number;
      fps: number;
      avgFrameMs: number;
      dpr: number;
    },
    counts: () => ({
      saveCalls,
      restoreCalls,
      clearCalls,
      drawCalls,
      gradCalls,
      currentDash,
      nativeHtml,
    }),
  };
}

describe("lanes-kit Canvas2D runtime", () => {
  it("renders all orbs and themes onto Canvas2D without SVG fallback or state leaks", () => {
    const startIdx = LANES_KIT_HTML.tail.indexOf("<script>") + "<script>".length;
    const endIdx = LANES_KIT_HTML.tail.lastIndexOf("</script>");
    const kitJs = LANES_KIT_HTML.tail.slice(startIdx, endIdx);
    const bootIdx = kitJs.lastIndexOf("var pe=document.getElementById");
    const libCode = `${kitJs.slice(0, bootIdx)}return { ze, de };})();`;
    const exported = new Function(
      "matchMedia",
      "document",
      "window",
      libCode.replace(/^\(\(\)=>\{/, "return (()=>{"),
    )(
      () => ({ matches: false, addEventListener: () => {} }),
      { hidden: false, addEventListener: () => {} },
      {},
    ) as {
      ze: (
        view: unknown,
        t: number,
        opts: {
          orb: string;
          theme: string;
          orbitT: number;
          size: number;
          reduce: boolean;
          compact: boolean;
        },
      ) => string;
      de: (opts: { clock: () => number }) => {
        setCall: (s: string) => void;
        update: (json: unknown, cfg: unknown) => void;
        view: unknown;
      };
    };

    const sim = exported.de({ clock: () => 1.5 });
    sim.setCall("speaking");
    sim.update(
      {
        epoch: 1,
        entries: [],
        lanes: { fast: "thinking", small: "thinking", large: "answered", bad: "failed" },
      },
      [
        { id: "fast", label: "fast" },
        { id: "small", label: "small" },
        { id: "large", label: "large" },
        { id: "bad", label: "bad" },
      ],
    );

    const harness = createCanvasHarness(false);
    expect(harness.canvasEl.width).toBe(720);
    expect(harness.canvasEl.height).toBe(720);

    for (const orb of LANES_KIT_ORBS) {
      for (const theme of LANES_KIT_THEMES) {
        const svg = exported.ze(sim.view, 2.3, {
          orb,
          theme,
          orbitT: 2.3,
          size: 240,
          reduce: false,
          compact: true,
        });
        harness.root.innerHTML = svg;
      }
    }

    const total = LANES_KIT_ORBS.length * LANES_KIT_THEMES.length;
    expect(harness.metrics().renderer).toBe("canvas");
    expect(harness.metrics().frames).toBe(total);
    expect(harness.counts().clearCalls).toBe(total);
    expect(harness.counts().saveCalls).toBe(harness.counts().restoreCalls);
    expect(harness.counts().drawCalls).toBeGreaterThan(0);
    expect(harness.counts().gradCalls).toBeGreaterThan(0);
    expect(harness.counts().currentDash).toEqual([]);
  });

  it("falls back cleanly to native SVG innerHTML when encountering an unsupported tag", () => {
    const harness = createCanvasHarness(false);
    const unsupported = '<svg viewBox="0 0 10 10"><foreignObject /></svg>';
    harness.root.innerHTML = unsupported;
    expect(harness.metrics().renderer).toBe("svg");
    expect(harness.canvasEl.parentNode).toBeNull();
    expect(harness.counts().nativeHtml).toBe(unsupported);
    expect(harness.counts().saveCalls).toBe(harness.counts().restoreCalls);
  });

  it("wraps frame timing ring buffers cleanly after 120 frames", () => {
    const harness = createCanvasHarness(false);
    const frameSvg = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="2" fill="#fff"/></svg>';
    for (let i = 0; i < 60; i += 1) {
      harness.advanceBy(16.666);
      harness.root.innerHTML = frameSvg;
    }
    expect(harness.metrics().fps).toBeCloseTo(60, 0);

    for (let i = 0; i < 125; i += 1) {
      harness.advanceBy(8.333);
      harness.root.innerHTML = frameSvg;
    }
    expect(harness.metrics().frames).toBe(185);
    expect(harness.metrics().fps).toBeCloseTo(120, 0);
  });
});
