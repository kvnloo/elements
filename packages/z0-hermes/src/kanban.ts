import type { FeedCard, ListRow, Tone } from "@t3tools/z0-cards/envelope";
import { FEED_CARD_SCHEMA } from "@t3tools/z0-cards/envelope";
import type { GatewayClient } from "./gateway.ts";

/** Kanban plugin routes are mounted under this prefix on the gateway. */
const KANBAN = "/api/plugins/kanban";

export interface KanbanTask {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly assignee: string | null;
  readonly priority: number;
}

export interface KanbanColumn {
  readonly name: string;
  readonly tasks: ReadonlyArray<KanbanTask>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Parses `GET /board`. Card ids + statuses equal `hermes kanban list` (PARITY #23). */
export function parseBoard(payload: unknown): ReadonlyArray<KanbanColumn> {
  const cols = isRecord(payload) && Array.isArray(payload["columns"]) ? payload["columns"] : [];
  const out: KanbanColumn[] = [];
  for (const col of cols) {
    if (!isRecord(col) || typeof col["name"] !== "string") continue;
    const tasks: KanbanTask[] = [];
    for (const t of Array.isArray(col["tasks"]) ? col["tasks"] : []) {
      if (!isRecord(t) || typeof t["id"] !== "string" || typeof t["title"] !== "string") continue;
      tasks.push({
        id: t["id"],
        title: t["title"],
        status: typeof t["status"] === "string" ? t["status"] : col["name"],
        assignee: typeof t["assignee"] === "string" ? t["assignee"] : null,
        priority: typeof t["priority"] === "number" ? t["priority"] : 0,
      });
    }
    out.push({ name: col["name"], tasks });
  }
  return out;
}

const STATUS_TONE: Readonly<Record<string, Tone>> = {
  running: "good",
  done: "good",
  blocked: "bad",
  review: "warn",
  triage: "warn",
};
const CARD_ORDER = ["blocked", "review", "running", "ready", "todo", "triage", "scheduled"];

/**
 * One list card for the Cards surface: what needs the owner first (blocked, review), then what is
 * moving. Done/archived stay off the card; the full board lives in its own screen.
 */
export function boardCard(
  columns: ReadonlyArray<KanbanColumn>,
  nowIso: string,
  rowLimit = 8,
): FeedCard | null {
  const rows: ListRow[] = [];
  for (const status of CARD_ORDER) {
    const col = columns.find((c) => c.name === status);
    for (const task of col?.tasks ?? []) {
      rows.push({
        id: task.id,
        label: task.title,
        detail: `${status}${task.assignee ? ` · ${task.assignee}` : ""}`,
        tone: STATUS_TONE[status] ?? "neutral",
      });
    }
  }
  if (rows.length === 0) return null;
  return {
    schema: FEED_CARD_SCHEMA,
    id: "hermes-kanban-board",
    kind: "list",
    createdAt: nowIso,
    title: "Kanban",
    app: "hermes",
    body: { rows: rows.slice(0, rowLimit) },
  };
}

export async function fetchBoard(client: GatewayClient): Promise<ReadonlyArray<KanbanColumn>> {
  return parseBoard(await client.getJson(`${KANBAN}/board`));
}

const enc = encodeURIComponent;

/** Board actions. Each returns the gateway's JSON so callers can refetch and show the result. */
export const kanbanActions = {
  comment: (c: GatewayClient, taskId: string, body: string, author = "z0code") =>
    c.postJson(`${KANBAN}/tasks/${enc(taskId)}/comments`, { body, author }),
  setStatus: (c: GatewayClient, taskId: string, status: string) =>
    c.patchJson(`${KANBAN}/tasks/${enc(taskId)}`, { status }),
  reclaim: (c: GatewayClient, taskId: string) =>
    c.postJson(`${KANBAN}/tasks/${enc(taskId)}/reclaim`, {}),
  reassign: (c: GatewayClient, taskId: string, assignee: string) =>
    c.postJson(`${KANBAN}/tasks/${enc(taskId)}/reassign`, { assignee }),
};
