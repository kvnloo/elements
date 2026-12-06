/**
 * `taku.feed-card/1` envelope and the eight card kinds Kevin's agents emit most.
 *
 * Domain model: one envelope (identity, time, origin) around one kind-specific body. A card is
 * either rendered natively (the eight kinds), or it is an untrusted long-tail MCP card that may
 * use a WebView, or it is rejected. `routeCard` makes that decision once, at the boundary.
 */

export const FEED_CARD_SCHEMA = "taku.feed-card/1" as const;

export const NATIVE_CARD_KINDS = [
  "metric",
  "list",
  "chart",
  "approval",
  "app",
  "needs-you",
  "receipt",
  "media-diff",
] as const;
export type NativeCardKind = (typeof NATIVE_CARD_KINDS)[number];

/** ephemeral-ui kit kinds (`card.v0.json`) that map onto a native kind, so the kit's JSON just works. */
export const EPHEMERAL_KIND_ALIASES: Readonly<Record<string, NativeCardKind>> = {
  metric: "metric",
  feed: "list",
  inbox: "list",
  search: "list",
  kanban: "list",
  graph: "chart",
  "trace-usage": "chart",
  approve: "approval",
  sign: "approval",
  notify: "needs-you",
  receipt: "receipt",
  file: "media-diff",
  frames: "media-diff",
  merge: "media-diff",
  home: "app",
  ci: "app",
  deploy: "app",
};

export interface CardLimits {
  readonly title: number;
  readonly rows: number;
  readonly points: number;
  readonly text: number;
}
export const CARD_LIMITS: CardLimits = { title: 120, rows: 24, points: 64, text: 600 };

export type Tone = "neutral" | "good" | "warn" | "bad";

export interface MetricBody {
  readonly value: string;
  readonly unit?: string;
  readonly delta?: string;
  readonly tone: Tone;
}
export interface ListRow {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly tone: Tone;
}
export interface ListBody {
  readonly rows: ReadonlyArray<ListRow>;
}
export interface ChartBody {
  readonly style: "line" | "bar";
  readonly points: ReadonlyArray<number>;
  readonly labels?: ReadonlyArray<string>;
  readonly unit?: string;
}
export interface ApprovalBody {
  readonly question: string;
  readonly detail?: string;
  /** Opaque handle the host uses to answer, e.g. a runtime request id. */
  readonly requestId: string;
  readonly risk: "low" | "high";
}
export interface AppBody {
  readonly appId: string;
  readonly state: string;
  readonly summary?: string;
  readonly href?: string;
}
export interface NeedsYouBody {
  readonly reason: string;
  readonly action: "approve" | "answer" | "review" | "open";
  readonly requestId?: string;
  readonly threadId?: string;
}
export interface ReceiptBody {
  readonly verb: string;
  readonly summary: string;
  readonly refs: ReadonlyArray<string>;
  /** Honest label: a receipt without proof says so. */
  readonly verified: boolean;
}
export interface MediaDiffBody {
  readonly mode: "image" | "diff";
  readonly uri?: string;
  readonly additions?: number;
  readonly deletions?: number;
  readonly path?: string;
}

interface Base<K extends NativeCardKind, B> {
  readonly schema: typeof FEED_CARD_SCHEMA;
  readonly id: string;
  readonly kind: K;
  readonly createdAt: string;
  readonly title: string;
  readonly app?: string;
  readonly threadId?: string;
  readonly body: B;
}

export type FeedCard =
  | Base<"metric", MetricBody>
  | Base<"list", ListBody>
  | Base<"chart", ChartBody>
  | Base<"approval", ApprovalBody>
  | Base<"app", AppBody>
  | Base<"needs-you", NeedsYouBody>
  | Base<"receipt", ReceiptBody>
  | Base<"media-diff", MediaDiffBody>;

export type CardRoute =
  | { readonly route: "native"; readonly card: FeedCard }
  /** Only for untrusted MCP long-tail cards; core chat flows never take this path. */
  | { readonly route: "webview"; readonly reason: "unknown-kind"; readonly kind: string }
  | { readonly route: "reject"; readonly reason: string };

type Obj = Readonly<Record<string, unknown>>;

const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.slice(0, max) : undefined;

const TONES: ReadonlyArray<Tone> = ["neutral", "good", "warn", "bad"];
const tone = (value: unknown): Tone =>
  typeof value === "string" && (TONES as ReadonlyArray<string>).includes(value)
    ? (value as Tone)
    : "neutral";

const finite = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

function parseBody(kind: NativeCardKind, raw: Obj): FeedCard["body"] | string {
  switch (kind) {
    case "metric": {
      const value = str(raw["value"], 40);
      if (!value) return "metric.value missing";
      const unit = str(raw["unit"], 12);
      const delta = str(raw["delta"], 24);
      return { value, tone: tone(raw["tone"]), ...(unit && { unit }), ...(delta && { delta }) };
    }
    case "list": {
      if (!Array.isArray(raw["rows"])) return "list.rows missing";
      const rows: ListRow[] = [];
      for (const [index, row] of raw["rows"].slice(0, CARD_LIMITS.rows).entries()) {
        if (!isObj(row)) continue;
        const label = str(row["label"], CARD_LIMITS.title);
        if (!label) continue;
        const detail = str(row["detail"], CARD_LIMITS.text);
        rows.push({
          id: str(row["id"], 80) ?? String(index),
          label,
          tone: tone(row["tone"]),
          ...(detail && { detail }),
        });
      }
      return rows.length > 0 ? { rows } : "list has no valid rows";
    }
    case "chart": {
      if (!Array.isArray(raw["points"])) return "chart.points missing";
      const points = raw["points"]
        .slice(0, CARD_LIMITS.points)
        .map(finite)
        .filter((n): n is number => n !== undefined);
      if (points.length < 2) return "chart needs >= 2 finite points";
      const labels = Array.isArray(raw["labels"])
        ? raw["labels"].slice(0, points.length).map((l) => String(l).slice(0, 16))
        : undefined;
      const unit = str(raw["unit"], 12);
      return {
        style: raw["style"] === "bar" ? "bar" : "line",
        points,
        ...(labels && { labels }),
        ...(unit && { unit }),
      };
    }
    case "approval": {
      const question = str(raw["question"], CARD_LIMITS.text);
      const requestId = str(raw["requestId"], 120);
      if (!question || !requestId) return "approval needs question + requestId";
      const detail = str(raw["detail"], CARD_LIMITS.text);
      return {
        question,
        requestId,
        risk: raw["risk"] === "high" ? "high" : "low",
        ...(detail && { detail }),
      };
    }
    case "app": {
      const appId = str(raw["appId"], 60);
      const state = str(raw["state"], 60);
      if (!appId || !state) return "app needs appId + state";
      const summary = str(raw["summary"], CARD_LIMITS.text);
      const href = str(raw["href"], 300);
      return {
        appId,
        state,
        ...(summary && { summary }),
        ...(href && /^https?:\/\//u.test(href) && { href }),
      };
    }
    case "needs-you": {
      const reason = str(raw["reason"], CARD_LIMITS.text);
      if (!reason) return "needs-you.reason missing";
      const action = ["approve", "answer", "review", "open"].includes(String(raw["action"]))
        ? (raw["action"] as NeedsYouBody["action"])
        : "open";
      const requestId = str(raw["requestId"], 120);
      const threadId = str(raw["threadId"], 120);
      return { reason, action, ...(requestId && { requestId }), ...(threadId && { threadId }) };
    }
    case "receipt": {
      const verb = str(raw["verb"], 40);
      const summary = str(raw["summary"], CARD_LIMITS.text);
      if (!verb || !summary) return "receipt needs verb + summary";
      const refs = Array.isArray(raw["refs"])
        ? raw["refs"].slice(0, 8).map((r) => String(r).slice(0, 80))
        : [];
      return { verb, summary, refs, verified: raw["verified"] === true };
    }
    case "media-diff": {
      const mode = raw["mode"] === "diff" ? "diff" : "image";
      const uri = str(raw["uri"], 500);
      const path = str(raw["path"], 200);
      const additions = finite(raw["additions"]);
      const deletions = finite(raw["deletions"]);
      if (mode === "image" && (!uri || !/^(https:|file:|content:|data:image\/)/u.test(uri))) {
        return "media.uri must be https/file/content/data:image";
      }
      return {
        mode,
        ...(uri && { uri }),
        ...(path && { path }),
        ...(additions !== undefined && { additions }),
        ...(deletions !== undefined && { deletions }),
      };
    }
  }
}

function nativeKind(kind: string): NativeCardKind | undefined {
  if ((NATIVE_CARD_KINDS as ReadonlyArray<string>).includes(kind)) return kind as NativeCardKind;
  return EPHEMERAL_KIND_ALIASES[kind];
}

/** Boundary: one place that turns arbitrary JSON into a routed card. Never throws. */
export function routeCard(raw: unknown): CardRoute {
  if (!isObj(raw)) return { route: "reject", reason: "not an object" };
  if (raw["schema"] !== FEED_CARD_SCHEMA) return { route: "reject", reason: "schema mismatch" };
  const id = str(raw["id"], 120);
  const kindRaw = str(raw["kind"], 60);
  if (!id || !kindRaw) return { route: "reject", reason: "id/kind missing" };
  const kind = nativeKind(kindRaw);
  if (!kind) return { route: "webview", reason: "unknown-kind", kind: kindRaw };
  const body = isObj(raw["body"]) ? parseBody(kind, raw["body"]) : "body missing";
  if (typeof body === "string") return { route: "reject", reason: body };
  const createdAt = str(raw["createdAt"], 40) ?? "1970-01-01T00:00:00.000Z";
  const title = str(raw["title"], CARD_LIMITS.title) ?? kind;
  const app = str(raw["app"], 60);
  const threadId = str(raw["threadId"], 120);
  const card = {
    schema: FEED_CARD_SCHEMA,
    id,
    kind,
    createdAt,
    title,
    ...(app && { app }),
    ...(threadId && { threadId }),
    body,
  } as FeedCard;
  return { route: "native", card };
}
