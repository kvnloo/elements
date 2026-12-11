// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const SHOWCASE_REACH_FILE = "apps/mobile/src/z0/showcase/showcaseReach.ts";

/** Route names and state ids declared in the pure reach table (read as text: apps/mobile is CJS). */
interface ReachTable {
  routes: Set<string>;
  states: Set<string>;
}

function showcaseReachTable(repoRoot: string): ReachTable {
  const source = NodeFS.readFileSync(NodePath.join(repoRoot, SHOWCASE_REACH_FILE), "utf8");
  const table = source.split("SHOWCASE_ROUTE_REACH")[1]?.split(/^};/m)[0] ?? "";
  const routes = new Set(Array.from(table.matchAll(/^ {2}([A-Za-z0-9]+):/gm), (m) => m[1]!));
  const states = new Set(Array.from(source.matchAll(/"(state:[^"]+)"/g), (m) => m[1]!));
  return { routes, states };
}

function showcaseReachLink(scheme: string, surfaceId: string): string {
  return `${scheme}://showcase/surface?id=${encodeURIComponent(surfaceId)}`;
}

/**
 * Every user-visible surface of apps/mobile, generated from source so coverage never depends on
 * which screens an agent happened to open. `surfaces.json` is the committed output; the test in
 * surfaceInventory.test.ts fails when source and manifest drift apart.
 */

export type SurfaceKind =
  | "route"
  | "modal"
  | "bottom-sheet"
  | "form-sheet"
  | "popover"
  | "menu"
  | "dialog"
  | "alert"
  | "toast"
  | "sheet-component"
  | "state";

export interface Surface {
  readonly id: string;
  readonly kind: SurfaceKind;
  readonly file: string;
  readonly line: number;
  /** Deep link template when one exists, else a tap path / opener description. */
  readonly reach: {
    readonly deepLink?: string;
    readonly tapPath?: string;
    readonly needsParams?: ReadonlyArray<string>;
    /** EXPO_PUBLIC_SHOWCASE=1 deep link that opens the route/state with fixture data. */
    readonly showcaseLink?: string;
  };
  readonly presentation?: string;
  readonly settings?: boolean;
}

export interface SurfaceManifest {
  readonly schemaVersion: "elements.surfaces.v1";
  readonly scheme: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly surfaces: ReadonlyArray<Surface>;
}

const SRC = "apps/mobile/src";
const SCHEME = "elements";

/** Source patterns that make a file an overlay host. Shared by the generator and the test. */
export const OVERLAY_PATTERNS: ReadonlyArray<{ readonly kind: SurfaceKind; readonly re: RegExp }> =
  [
    { kind: "modal", re: /<Modal\b|from "react-native-modal"/ },
    { kind: "bottom-sheet", re: /\bBottomSheet(?:Modal|View|Context)?\b/ },
    { kind: "form-sheet", re: /formSheet|\bFitSheet\b|\bsheetRoute\(/ },
    { kind: "popover", re: /<Popover\b|\bPopover(?:Content|Anchor|Root)\b/ },
    {
      kind: "menu",
      re: /<(?:Context|Dropdown|Anchored)?Menu\b|\bMenuPopup\b|\bContextMenu\b|\bDropdownMenu\b/,
    },
    { kind: "dialog", re: /<Dialog\b|\bDialog(?:Root|Content)\b/ },
    { kind: "alert", re: /\bAlert\.alert\(/ },
    { kind: "toast", re: /\btoast\.[a-z]+\(|\bshowToast\(|<Toast\b|\bToastHost\b/ },
  ];

const SHEET_FILE_RE =
  /(Sheet|Modal|Popover|Popup|Dialog|Toast|Menu)[A-Za-z]*\.(android\.|ios\.)?tsx$/;
const STATE_FILE_RE = /(Empty|Error|Loading|Skeleton|Placeholder)[A-Za-z]*\.(android\.|ios\.)?tsx$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "__snapshots__") continue;
      // EXPO_PUBLIC_SHOWCASE harness: dev-only, renders mock overlays; never a product surface.
      if (full.endsWith(NodePath.join("src", "z0", "showcase"))) continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out.sort();
}

export function sourceFiles(repoRoot: string): string[] {
  return walk(NodePath.join(repoRoot, SRC)).map((f) => NodePath.relative(repoRoot, f));
}

function lineOf(source: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index; i += 1) if (source.charCodeAt(i) === 10) n += 1;
  return n;
}

function paramsOf(linking: string): string[] {
  return [...linking.matchAll(/:([A-Za-z]+)\??/g)].map((m) => m[1]!);
}

function presentationOf(optionsExpr: string): string | undefined {
  const m = /\b(sheetRoute|modalRoute|pageRoute|immersiveRoute|settingsPage)\(/.exec(optionsExpr);
  return m?.[1];
}

/** Routes declared with `Name: createNativeStackScreen({ screen, linking, options })`. */
function routesIn(file: string, source: string, reach: ReachTable): Surface[] {
  const out: Surface[] = [];
  const re = /^\s{2,}([A-Za-z0-9_]+):\s*createNativeStackScreen\(\{/gm;
  for (const m of source.matchAll(re)) {
    const start = m.index!;
    let depth = 0;
    let end = start;
    for (let i = start + m[0].length - 1; i < source.length; i += 1) {
      const ch = source[i];
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const body = source.slice(start, end);
    const name = m[1]!;
    const linking = /linking:\s*"([^"]*)"/.exec(body)?.[1];
    const screen = /screen:\s*([A-Za-z0-9_]+)/.exec(body)?.[1];
    const needsParams = linking ? paramsOf(linking) : [];
    const presentation = presentationOf(body);
    const isSettings = /^Settings/.test(name) || (linking?.startsWith("settings") ?? false);
    out.push({
      id: `route:${name}`,
      kind: "route",
      file,
      line: lineOf(source, start),
      reach: {
        ...(linking
          ? {
              deepLink: `${SCHEME}://${linking}`,
              ...(needsParams.length > 0 ? { needsParams } : {}),
            }
          : { tapPath: `navigate("${name}")${screen ? ` (screen ${screen})` : ""}` }),
        ...(reach.routes.has(name)
          ? { showcaseLink: showcaseReachLink(SCHEME, `route:${name}`) }
          : {}),
      },
      ...(presentation ? { presentation } : {}),
      ...(isSettings ? { settings: true } : {}),
    });
  }
  return out;
}

export function buildSurfaceInventory(repoRoot: string): SurfaceManifest {
  const surfaces: Surface[] = [];
  const reach = showcaseReachTable(repoRoot);
  for (const file of sourceFiles(repoRoot)) {
    const source = NodeFS.readFileSync(NodePath.join(repoRoot, file), "utf8");
    surfaces.push(...routesIn(file, source, reach));

    const kinds = new Set<SurfaceKind>();
    for (const { kind, re } of OVERLAY_PATTERNS) {
      const m = re.exec(source);
      if (!m || kinds.has(kind)) continue;
      kinds.add(kind);
      surfaces.push({
        id: `${kind}:${file.slice(SRC.length + 1)}`,
        kind,
        file,
        line: lineOf(source, m.index),
        reach: { tapPath: `opened by ${NodePath.basename(file)} (see journeys)` },
        ...(/settings/i.test(file) ? { settings: true } : {}),
      });
    }
    const base = NodePath.basename(file);
    if (kinds.size === 0 && SHEET_FILE_RE.test(base)) {
      surfaces.push({
        id: `sheet-component:${file.slice(SRC.length + 1)}`,
        kind: "sheet-component",
        file,
        line: 1,
        reach: { tapPath: `rendered by a parent of ${base}` },
        ...(/settings/i.test(file) ? { settings: true } : {}),
      });
    }
    if (STATE_FILE_RE.test(base)) {
      const stateId = `state:${file.slice(SRC.length + 1)}`;
      surfaces.push({
        id: stateId,
        kind: "state",
        file,
        line: 1,
        reach: {
          tapPath: `empty/error/loading state rendered by a parent of ${base}`,
          ...(reach.states.has(stateId)
            ? { showcaseLink: showcaseReachLink(SCHEME, stateId) }
            : {}),
        },
        ...(/settings/i.test(file) ? { settings: true } : {}),
      });
    }
  }
  const counts: Record<string, number> = {};
  for (const s of surfaces) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
  counts.total = surfaces.length;
  return { schemaVersion: "elements.surfaces.v1", scheme: SCHEME, counts, surfaces };
}
