// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Surface, SurfaceManifest } from "./surfaceInventory.js";

/**
 * Per-call-site proof: every overlay file is a themed primitive or paints no local override.
 */

/** Hard-coded colour in an overlay-bearing file. */
const COLOR_LITERAL_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;
/** Transparent / raw-palette surface in className or style. */
const BAD_SURFACE_RE =
  /\bbg-(?:transparent|white|black|black\/\d+|white\/\d+)\b|backgroundColor:\s*["'`](?:transparent|#|rgb)/;
/** Local opacity override of an overlay container. */
const OPACITY_OVERRIDE_RE = /\bopacity\s*:\s*0?\.\d|(?<![:\w-])opacity-\d+\b/;
/** Theme-sourced surface evidence. */
const THEMED_SURFACE_RE =
  /\bbg-(?:sheet|sheet-solid|card|card-alt|card-solid|header|backdrop|popover|screen|secondary|background)\b|useOverlayTokens|useThemeColor|useResolveClassNames|themeVariables|overlaySurfaceStyle/;
/** Imports of a shared themed presenter. */
const PRESENTER_IMPORT_RE =
  /from\s+["'][^"']*(?:components\/ui\/(?:Sheet|FitSheet|Menu|MenuPopup|Dialog|Toast|PaneSheet|SplitButton|AndroidAnchoredMenu|KeyboardSheetBody|SheetHeader|SheetIntro|SheetPane|FilePreviewModal|VideoPreviewModal|NumberField|RefreshControl|AppBar|EmptyState|ErrorBanner|LoadingStrip|GlassSurface)|\.\/(?:Sheet|FitSheet|Menu|MenuPopup|Dialog|Toast|PaneSheet|KeyboardSheetBody|SheetHeader|SheetIntro|SheetPane|AndroidAnchoredMenu|BottomSheetContext)|glass\/(?:Z0GlassPopover|themedOverlay)|ui\/(?:Sheet|FitSheet|Menu|Dialog|Toast)|@expo\/ui|expo-router|@react-navigation|react-native-screens|@gorhom\/bottom-sheet|[^"']*sheet-surface|[^"']*route-options)[^"']*["']/;
/** OS-owned presenters: themed by the platform, no JS surface to override. */
const NATIVE_PRESENTER_RE =
  /\bAlert\.alert\(|\bContextMenu\b|\bDropdownMenu\b|nativeHeaderMenu|@react-native-menu\/menu|<Toolbar\.Menu\b/;

export interface Allow {
  readonly file: string;
  readonly reason: string;
}

/**
 * Explicit, justified exceptions. Anything added here must say why the literal is not an
 * overlay surface (data colour, shadow, generated, scrim defined by the primitive itself).
 */
export const CALL_SITE_ALLOWLIST: ReadonlyArray<Allow> = [
  {
    file: "apps/mobile/src/Stack.tsx",
    reason:
      "route container contentStyle is transparent so each sheet screen paints its own themed bg-sheet; not an overlay surface",
  },
  {
    file: "apps/mobile/src/components/MediaActionsMenu.tsx",
    reason: "white glyph tint sits on a dark media scrim over user video, not on a themed surface",
  },
  {
    file: "apps/mobile/src/components/ui/Dialog.android.tsx",
    reason:
      "white label on a destructive fill whose colour is contrast-solved to 5.5:1 against #fff; transparent only for the outlined button container",
  },
  {
    file: "apps/mobile/src/components/ui/FilePreviewModal.android.tsx",
    reason:
      "full-bleed media viewer chrome: black/70 header over file content, text is white by design",
  },
  {
    file: "apps/mobile/src/components/ui/Sheet.tsx",
    reason: "rgba(0,0,0,0) is the native header's transparent bar over the bg-sheet screen",
  },
  {
    file: "apps/mobile/src/components/ui/Toast.tsx",
    reason:
      "rgba literals are the toast drop shadow colour only; surface is GlassSurface/bg-glass-fallback (opaque on Android)",
  },
  {
    file: "apps/mobile/src/components/ui/VideoPreviewModal.android.tsx",
    reason: "white spinner on a black video stage",
  },
  {
    file: "apps/mobile/src/features/devices/DevicePreviewRouteScreen.tsx",
    reason:
      "bg-black/30 is a scrim over the device mirror; menu surface comes from the shared menu primitive",
  },
  {
    file: "apps/mobile/src/features/review/ReviewCommentComposerSheet.tsx",
    reason:
      "bg-transparent is the text input inside the bg-sheet container; the sheet surface itself is themed",
  },
  {
    file: "apps/mobile/src/features/threads/ThreadFeed.tsx",
    reason:
      "bg-black is the letterbox behind inline video, not a menu/overlay surface; the menu uses the shared primitive",
  },
  {
    file: "apps/mobile/src/features/threads/thread-list-v2-items.tsx",
    reason: "rgba is android_ripple colour only",
  },
  {
    file: "apps/mobile/src/native/EnrichedMarkdownText.tsx",
    reason: "syntax-highlight data colours (code tokens), not a surface; context menu is OS-native",
  },
  {
    file: "apps/mobile/src/z0/BiometricApprovalSheet.tsx",
    reason: "bg-black/30 is the modal scrim; the card is bg-card-alt (theme token, opaque)",
  },
  {
    file: "apps/mobile/src/z0/dock/LiveActivityDockPill.tsx",
    reason:
      "literals are fallbacks after theme[--color-*] lookups and tone accents (brand data colours), shadow #000",
  },
  {
    file: "apps/mobile/src/z0/filters/HomeFilterSheet.tsx",
    reason:
      "literals are fallbacks after theme[--color-screen/--color-card-alt] lookups plus the scrim",
  },
  {
    file: "apps/mobile/src/z0/openui/OpenUiGallery.tsx",
    reason:
      "status data colours (ok/warn/bad/info, dark+light pairs) and a media-viewer close glyph on a dark scrim",
  },
  {
    file: "apps/mobile/src/features/hermes/HermesRouteScreen.tsx",
    reason: "opacity-50 is the disabled state of two buttons, not the alert or its container",
  },
  {
    file: "apps/mobile/src/features/home/HostPressurePill.tsx",
    reason: "opacity-50 dims only the Stop button while stopping; the toast surface is untouched",
  },
  {
    file: "apps/mobile/src/features/pull-requests/PullRequestFiles.tsx",
    reason: "opacity-40 dims a 44dp placeholder icon slot, not a menu surface",
  },
  {
    file: "apps/mobile/src/features/pull-requests/PullRequestListRow.tsx",
    reason: "opacity-50 is the busy state of a row action, not the menu container",
  },
  {
    file: "apps/mobile/src/z0/glass/Z0GlassPopover.tsx",
    reason: "opacity 0.45 applies only to disabled items inside the opaque themed popover",
  },
];

/** Any background paint at all disqualifies a layout-only entry. */
const LAYOUT_PAINT_RE = /\bbg-[\w/-]+|backgroundColor|\bstyle=\{\{[^}]*background/;

/** Paint-capable JSX; a generic such as `useRef<View>` or `Pick<PressableProps>` follows a word char. */
const RENDER_TAG_RE =
  /(?<![\w$.\])])<(View|Pressable|Modal|ScrollView|Text|SafeAreaView|TouchableOpacity|FlatList|Animated\.View|Frame)(?=[\s/>])/g;

/** Paint-capable JSX tag names a source file renders (empty for types/contract-only files). */
export function renderedTags(src: string): string[] {
  return Array.from(src.matchAll(RENDER_TAG_RE), (m) => m[1] ?? "");
}

/**
 * Files that render JSX containers but paint no surface. Each entry is checked live: a file
 * that gains any bg-* / backgroundColor stops being layout-only and falls back to the failing path.
 */
export const LAYOUT_ONLY_ALLOWLIST: ReadonlyArray<Allow> = [
  {
    file: "apps/mobile/src/features/threads/ComposerPopoverAnchor.tsx",
    reason:
      "absolute-position wrapper that reports its height to the host; the popover child paints",
  },
  {
    file: "apps/mobile/src/features/threads/ComposerPopoverAnchor.android.tsx",
    reason: "measures the anchor frame and positions the popover child; its Views carry no paint",
  },
  {
    file: "apps/mobile/src/features/threads/ComposerPopoverHost.tsx",
    reason: "portal host View that only provides a measure ref and context; content paints itself",
  },
  {
    file: "apps/mobile/src/features/threads/git/gitSheetComponents.tsx",
    reason:
      "flex-1 row wrapper around a Button; the git sheet surface is the shared Sheet primitive",
  },
];

export interface CallSiteVerdict {
  readonly id: string;
  readonly file: string;
  readonly role: "primitive" | "call-site";
  readonly ok: boolean;
  readonly why: string;
}

const PRIMITIVE_FILE_RE = /(?:components\/ui\/|z0\/glass\/|z0\/openui\/|native\/sheet-surface)/;

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

export function judgeSurface(repoRoot: string, s: Surface): CallSiteVerdict {
  const raw = NodeFS.readFileSync(NodePath.join(repoRoot, s.file), "utf8");
  return judgeSource(s, raw);
}

/** Pure judge over a file's source; exported so tests can pin fixtures. */
export function judgeSource(s: Surface, raw: string): CallSiteVerdict {
  const src = stripComments(raw);
  const role = PRIMITIVE_FILE_RE.test(s.file) ? "primitive" : "call-site";
  const allowed = CALL_SITE_ALLOWLIST.find((a) => a.file === s.file);
  const base = { id: s.id, file: s.file, role } as const;
  if (allowed) return { ...base, ok: true, why: `allowlisted: ${allowed.reason}` };
  const color = COLOR_LITERAL_RE.exec(src)?.[0];
  const bad = BAD_SURFACE_RE.exec(src)?.[0];
  if (color) return { ...base, ok: false, why: `colour literal ${color}` };
  if (bad) return { ...base, ok: false, why: `non-token surface ${bad}` };
  if (OPACITY_OVERRIDE_RE.test(src)) {
    return { ...base, ok: false, why: "opacity override on an overlay site" };
  }
  const native = NATIVE_PRESENTER_RE.test(src);
  const themed = THEMED_SURFACE_RE.test(src);
  const presenter = PRESENTER_IMPORT_RE.test(src);
  if (native || themed || presenter) {
    return {
      ...base,
      ok: true,
      why: presenter ? "themed presenter" : native ? "native presenter" : "themed surface tokens",
    };
  }
  // No positive theme evidence. Pass only on structural proof: the file renders no JSX at all
  // (types/contracts/context), or it is a named layout-only wrapper whose reason is on record.
  const rendered = renderedTags(src);
  if (rendered.length === 0) {
    return { ...base, ok: true, why: "no rendered JSX (types/contract only)" };
  }
  const layout = LAYOUT_ONLY_ALLOWLIST.find((a) => a.file === s.file);
  if (layout && !LAYOUT_PAINT_RE.test(src))
    return { ...base, ok: true, why: `layout-only allowlisted: ${layout.reason}` };
  return {
    ...base,
    ok: false,
    why: `renders <${rendered[0]}> without a themed presenter, theme tokens or layout-only allowlist entry`,
  };
}

export function judgeAllCallSites(repoRoot: string, manifest: SurfaceManifest): CallSiteVerdict[] {
  return manifest.surfaces
    .filter((s) => s.kind !== "route" && s.kind !== "state")
    .map((s) => judgeSurface(repoRoot, s));
}
