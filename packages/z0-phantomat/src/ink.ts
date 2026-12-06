/**
 * S-Pen ink -> intent. `androidx.ink` supplies strokes (points plus the brush that drew them);
 * this module is the pure boundary that decides what a stroke means and which card it targets.
 *
 * Gestures (design decision, no prior spec): `circle` and `highlight` are annotations that open a
 * typed inline prompt chip, `declare` is a straight horizontal pen underline (declare this card's
 * statement as a decision), `gate` is a checkmark that approves, and only on approval cards.
 */
import type { Rect } from "./zoom.ts";

export interface InkPoint {
  readonly x: number;
  readonly y: number;
}
export interface InkStroke {
  readonly brush: "pen" | "highlighter";
  readonly points: ReadonlyArray<InkPoint>;
}
export type InkGesture = "circle" | "highlight" | "declare" | "gate" | "unknown";

export interface InkCard {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly rect: Rect;
  /** Present on approval cards; the gate gesture resolves this request. */
  readonly requestId?: string | undefined;
}

const dist = (a: InkPoint, b: InkPoint): number => Math.hypot(a.x - b.x, a.y - b.y);
const pathLength = (pts: ReadonlyArray<InkPoint>): number =>
  pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + dist(pts[i - 1]!, p)), 0);

function bounds(pts: ReadonlyArray<InkPoint>): Rect {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

const MIN_POINTS = 5;
const MIN_SIZE_PX = 24;

/** Screen y grows downward: the vertex is the lowest point, first leg goes down, second rises further. */
function isCheckmark(pts: ReadonlyArray<InkPoint>, b: Rect): boolean {
  let vi = 0;
  pts.forEach((p, i) => {
    if (p.y > pts[vi]!.y) vi = i;
  });
  if (vi < 1 || vi > pts.length - 2) return false;
  const start = pts[0]!;
  const vertex = pts[vi]!;
  const end = pts[pts.length - 1]!;
  const down = vertex.y - start.y;
  const up = vertex.y - end.y;
  return (
    down > b.height * 0.2 &&
    up > b.height * 0.6 &&
    up > down &&
    vertex.x > start.x &&
    end.x - vertex.x > vertex.x - start.x
  );
}

export function classifyStroke(stroke: InkStroke): InkGesture {
  const pts = stroke.points;
  if (pts.length < MIN_POINTS) return "unknown";
  const b = bounds(pts);
  const len = pathLength(pts);

  const flat = b.width >= MIN_SIZE_PX * 2 && b.height <= b.width * 0.15 && len <= b.width * 1.25;
  if (flat) return stroke.brush === "highlighter" ? "highlight" : "declare";
  if (stroke.brush === "highlighter" && b.width >= MIN_SIZE_PX * 2 && b.height <= b.width * 0.35)
    return "highlight";

  if (b.width < MIN_SIZE_PX || b.height < MIN_SIZE_PX) return "unknown";
  if (isCheckmark(pts, b)) return "gate";

  const closed = dist(pts[0]!, pts[pts.length - 1]!) <= Math.max(MIN_SIZE_PX, len * 0.2);
  const rounded = len >= (b.width + b.height) * 1.2 && len <= (b.width + b.height) * 2.2;
  return closed && rounded ? "circle" : "unknown";
}

/** Cards the stroke refers to: circle by enclosed centers, everything else by box overlap. */
function targetCards(
  stroke: InkStroke,
  gesture: InkGesture,
  cards: ReadonlyArray<InkCard>,
): ReadonlyArray<InkCard> {
  const b = bounds(stroke.points);
  return cards.filter((c) => {
    if (gesture === "circle") {
      const cx = c.rect.x + c.rect.width / 2;
      const cy = c.rect.y + c.rect.height / 2;
      return cx >= b.x && cx <= b.x + b.width && cy >= b.y && cy <= b.y + b.height;
    }
    return !(
      b.x > c.rect.x + c.rect.width ||
      b.x + b.width < c.rect.x ||
      b.y > c.rect.y + c.rect.height ||
      b.y + b.height < c.rect.y
    );
  });
}

export interface PromptChip {
  readonly type: "prompt-chip";
  readonly gesture: "circle" | "highlight" | "declare";
  readonly cardId: string;
  readonly label: string;
  readonly text: string;
  readonly status: "awaiting-text";
}
export type InkAction =
  | PromptChip
  | { readonly type: "gate"; readonly cardId: string; readonly requestId: string }
  | { readonly type: "none"; readonly reason: string };

/** One stroke -> one action on the single best target (largest overlap with the stroke box). */
export function resolveInk(stroke: InkStroke, cards: ReadonlyArray<InkCard>): InkAction {
  const gesture = classifyStroke(stroke);
  if (gesture === "unknown") return { type: "none", reason: "unrecognized stroke" };
  const hits = targetCards(stroke, gesture, cards);
  if (hits.length === 0) return { type: "none", reason: "no card under stroke" };
  const b = bounds(stroke.points);
  const overlap = (c: InkCard): number =>
    Math.max(0, Math.min(b.x + b.width, c.rect.x + c.rect.width) - Math.max(b.x, c.rect.x)) *
    Math.max(0, Math.min(b.y + b.height, c.rect.y + c.rect.height) - Math.max(b.y, c.rect.y));
  const card = [...hits].sort((p, q) => overlap(q) - overlap(p))[0]!;
  if (gesture === "gate") {
    // A checkmark never approves anything that is not an approval awaiting that exact request.
    return card.kind === "approval" && card.requestId
      ? { type: "gate", cardId: card.id, requestId: card.requestId }
      : { type: "none", reason: "gate only approves approval cards" };
  }
  const label = { circle: "About this", highlight: "Highlighted", declare: "Declare" }[gesture];
  return {
    type: "prompt-chip",
    gesture,
    cardId: card.id,
    label: `${label}: ${card.title}`,
    text: "",
    status: "awaiting-text",
  };
}

/** The chip stays a draft until the user types; empty text never becomes a prompt. */
export function submitChip(chip: PromptChip, typed: string): string | null {
  const text = typed.trim();
  return text === "" ? null : `[${chip.gesture} on ${chip.cardId}] ${text}`;
}
