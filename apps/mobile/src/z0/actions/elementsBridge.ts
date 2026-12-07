/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import {
  dismissEphemeralSurface,
  parseShowEphemeralSurfaceInput,
  showEphemeralSurface,
  updateEphemeralSurfaceHeight,
  type EphemeralSurfacePlacement,
} from "./ephemeralSurface";
import { clearEphemeralPalette } from "./ephemeralPalette";
import {
  getZ0AppState,
  isZ0ActionId,
  runZ0Action,
  type Z0ActionId,
  type Z0ActionResult,
  type Z0AppStateSnapshot,
} from "./z0Action";

export const ELEMENTS_BRIDGE_CALL_METHOD = "elements/call";
export const ELEMENTS_BRIDGE_GET_STATE_METHOD = "elements/get-state";
export const ELEMENTS_BRIDGE_PIN_METHOD = "elements/pin";
export const ELEMENTS_BRIDGE_UNPIN_METHOD = "elements/unpin";
export const ELEMENTS_BRIDGE_RESIZE_METHOD = "elements/resize";
export const ELEMENTS_BRIDGE_STATE_NOTIFICATION = "elements/notifications/state-changed";

/**
 * Explicit allowlist of app-control actions an ephemeral HTML surface may invoke through
 * `window.elements.call(action, args)`. Strictly scoped to declarative UI/settings/theme/overlay
 * actions — never shell execution, secrets, or arbitrary network calls.
 */
export const Z0_BRIDGE_ALLOWED_ACTIONS: ReadonlySet<Z0ActionId> = new Set<Z0ActionId>([
  "set_theme",
  "apply_palette",
  "save_palette",
  "reset_palette",
  "set_glass",
  "set_blur",
  "set_glass_material",
  "set_glass_intensity",
  "set_font",
  "set_setting",
  "get_state",
  "set_driving_mode",
  "set_filter",
  "search_threads",
  "open_filters",
  "navigate",
  "show_brief",
  "hide_brief",
  "show_surface",
  "dismiss_surface",
]);

export type ElementsBridgeRequest =
  | {
      readonly kind: "call";
      readonly id: string | number;
      readonly action: string;
      readonly args: Record<string, unknown>;
    }
  | {
      readonly kind: "get-state";
      readonly id: string | number;
    }
  | {
      readonly kind: "pin";
      readonly id: string | number;
      readonly title?: string;
      readonly height?: number;
      readonly placement?: EphemeralSurfacePlacement;
      readonly html?: string;
    }
  | {
      readonly kind: "unpin";
      readonly id: string | number;
      readonly restorePalette: boolean;
    }
  | {
      readonly kind: "resize";
      readonly id: string | number;
      readonly height: number;
    };

export interface ElementsBridgeHostContext {
  /** Inline render URI when hosted inside `HtmlRenderWebView`, so `pin()` can float the same page. */
  readonly sourceUri?: string;
  readonly sourceHtml?: string;
  readonly defaultTitle?: string;
}

export interface ElementsBridgeDispatchResult {
  readonly id: string | number;
  readonly result: unknown;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses a JSON-RPC 2.0 `elements/*` request posted from a rendered HTML page. */
export function readElementsBridgeRequest(data: unknown): ElementsBridgeRequest | null {
  if (!isObject(data)) return null;
  if (data.jsonrpc !== "2.0" || typeof data.method !== "string") return null;
  const id = data.id;
  if (typeof id !== "string" && typeof id !== "number") return null;
  const params = isObject(data.params) ? data.params : {};

  switch (data.method) {
    case ELEMENTS_BRIDGE_CALL_METHOD: {
      if (typeof params.action !== "string" || params.action.trim().length === 0) return null;
      const args = isObject(params.args) ? params.args : {};
      return { kind: "call", id, action: params.action.trim(), args };
    }
    case ELEMENTS_BRIDGE_GET_STATE_METHOD:
      return { kind: "get-state", id };
    case ELEMENTS_BRIDGE_PIN_METHOD: {
      const title = typeof params.title === "string" ? params.title : undefined;
      const height =
        typeof params.height === "number" && Number.isFinite(params.height)
          ? params.height
          : undefined;
      const placement =
        params.placement === "floating" ||
        params.placement === "sheet" ||
        params.placement === "dock"
          ? params.placement
          : undefined;
      const html = typeof params.html === "string" ? params.html : undefined;
      return {
        kind: "pin",
        id,
        ...(title !== undefined ? { title } : {}),
        ...(height !== undefined ? { height } : {}),
        ...(placement !== undefined ? { placement } : {}),
        ...(html !== undefined ? { html } : {}),
      };
    }
    case ELEMENTS_BRIDGE_UNPIN_METHOD:
      return { kind: "unpin", id, restorePalette: params.restorePalette === true };
    case ELEMENTS_BRIDGE_RESIZE_METHOD: {
      if (typeof params.height !== "number" || !Number.isFinite(params.height)) return null;
      return { kind: "resize", id, height: params.height };
    }
    default:
      return null;
  }
}

/** Dispatches a validated `elements/*` bridge request into `Z0Action` / ephemeral surface stores. */
export function handleElementsBridgeRequest(
  request: ElementsBridgeRequest,
  context: ElementsBridgeHostContext = {},
): ElementsBridgeDispatchResult {
  switch (request.kind) {
    case "call": {
      const normalized = request.action.startsWith("z0_")
        ? request.action.slice(3)
        : request.action;
      if (!isZ0ActionId(normalized) || !Z0_BRIDGE_ALLOWED_ACTIONS.has(normalized)) {
        const refused: Z0ActionResult = {
          ok: false,
          say: `Action "${request.action}" is not allowed from an ephemeral surface.`,
        };
        return { id: request.id, result: refused };
      }
      return { id: request.id, result: runZ0Action(normalized, request.args) };
    }
    case "get-state":
      return { id: request.id, result: getZ0AppState() };
    case "pin": {
      const candidate = {
        title: request.title ?? context.defaultTitle ?? "Ephemeral control",
        ...(request.height !== undefined ? { height: request.height } : {}),
        ...(request.placement !== undefined ? { placement: request.placement } : {}),
        ...(request.html !== undefined
          ? { html: request.html }
          : context.sourceUri !== undefined
            ? { uri: context.sourceUri }
            : context.sourceHtml !== undefined
              ? { html: context.sourceHtml }
              : {}),
      };
      const parsed = parseShowEphemeralSurfaceInput(candidate, {
        allowTrustedOriginUri: request.html === undefined && context.sourceUri !== undefined,
      });
      if (!parsed) {
        return {
          id: request.id,
          result: { ok: false, say: "Could not pin this ephemeral surface." },
        };
      }
      const surface = showEphemeralSurface(parsed);
      return {
        id: request.id,
        result: {
          ok: true,
          say: `${surface.title} pinned on screen.`,
          data: { id: surface.id, placement: surface.placement, height: surface.height },
        },
      };
    }
    case "unpin": {
      const closed = dismissEphemeralSurface();
      if (request.restorePalette) clearEphemeralPalette();
      return {
        id: request.id,
        result: { ok: true, say: closed ? "Unpinned." : "Not pinned." },
      };
    }
    case "resize": {
      updateEphemeralSurfaceHeight(request.height);
      return { id: request.id, result: { ok: true } };
    }
  }
}

export function elementsBridgeResponseMessage(id: string | number, result: unknown) {
  return { jsonrpc: "2.0", id, result } as const;
}

export function elementsBridgeStateNotification(state: Z0AppStateSnapshot) {
  return {
    jsonrpc: "2.0",
    method: ELEMENTS_BRIDGE_STATE_NOTIFICATION,
    params: { state },
  } as const;
}

export function elementsBridgeInjectScript(message: unknown): string {
  return `window.postMessage(${JSON.stringify(message)}, "*"); true;`;
}

/**
 * Injected BEFORE page scripts run (`injectedJavaScriptBeforeContentLoaded`) so any ephemeral
 * HTML+JS page immediately has `window.elements` ready on line 1.
 */
export const ELEMENTS_BRIDGE_INJECTED_SCRIPT = `(function(){
  if (window.elements && window.elements.__t3Bridge === 1) return;
  var seq = 0;
  var pending = Object.create(null);
  var listeners = [];
  function post(msg) {
    if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === "function") {
      window.ReactNativeWebView.postMessage(JSON.stringify(msg));
    } else if (window.parent && window.parent !== window) {
      window.parent.postMessage(msg, "*");
    }
  }
  function rpc(method, params) {
    return new Promise(function(resolve, reject) {
      var id = "el-" + (++seq);
      var timer = setTimeout(function() {
        if (pending[id]) {
          delete pending[id];
          resolve({ ok: false, say: "Elements host timed out." });
        }
      }, 8000);
      pending[id] = function(res, err) {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(res);
      };
      post({ jsonrpc: "2.0", id: id, method: method, params: params || {} });
    });
  }
  window.addEventListener("message", function(event) {
    var d = event && event.data;
    if (typeof d === "string") {
      try { d = JSON.parse(d); } catch (_) { return; }
    }
    if (!d || typeof d !== "object" || d.jsonrpc !== "2.0") return;
    if (d.id !== undefined && pending[d.id]) {
      var fn = pending[d.id];
      delete pending[d.id];
      fn(d.result, d.error);
      return;
    }
    if (d.method === ${JSON.stringify(ELEMENTS_BRIDGE_STATE_NOTIFICATION)} && d.params && d.params.state) {
      var st = d.params.state;
      for (var i = 0; i < listeners.length; i++) {
        try { listeners[i](st); } catch (_) {}
      }
    }
  });
  var api = {
    __t3Bridge: 1,
    version: 1,
    call: function(action, args) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_CALL_METHOD)}, { action: action, args: args || {} });
    },
    getState: function() {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_GET_STATE_METHOD)}, {});
    },
    onState: function(fn) {
      if (typeof fn !== "function") return function() {};
      listeners.push(fn);
      return function() {
        var idx = listeners.indexOf(fn);
        if (idx >= 0) listeners.splice(idx, 1);
      };
    },
    pin: function(opts) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_PIN_METHOD)}, opts || {});
    },
    unpin: function(opts) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_UNPIN_METHOD)}, opts || {});
    },
    dismiss: function(opts) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_UNPIN_METHOD)}, opts || {});
    },
    resize: function(height) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_RESIZE_METHOD)}, { height: Number(height) });
    },
    applyPalette: function(palette) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_CALL_METHOD)}, { action: "apply_palette", args: palette || {} });
    },
    savePalette: function() {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_CALL_METHOD)}, { action: "save_palette", args: {} });
    },
    resetPalette: function(keep) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_CALL_METHOD)}, { action: "reset_palette", args: { keep: keep === true } });
    },
    setTheme: function(mode) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_CALL_METHOD)}, { action: "set_theme", args: { mode: mode } });
    },
    setGlass: function(mode) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_CALL_METHOD)}, { action: "set_glass", args: { mode: mode } });
    },
    setBlur: function(strength) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_CALL_METHOD)}, { action: "set_blur", args: { strength: strength } });
    },
    setFont: function(spec) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_CALL_METHOD)}, { action: "set_font", args: spec || {} });
    },
    setSetting: function(key, value) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_CALL_METHOD)}, { action: "set_setting", args: { key: key, value: value } });
    },
    navigate: function(to) {
      return rpc(${JSON.stringify(ELEMENTS_BRIDGE_CALL_METHOD)}, { action: "navigate", args: { to: to } });
    }
  };
  Object.defineProperty(window, "elements", { value: Object.freeze(api), configurable: false, writable: false });
})(); true;`;
