import { avatarFor, type BotAvatar } from "./avatar.ts";
import type { GatewayClient } from "./gateway.ts";

/** A Hermes profile is a bot (PARITY #10): names equal `hermes profile list`. */
export interface Bot {
  readonly name: string;
  readonly label: string;
  readonly title: string;
  readonly model: string | null;
  readonly isDefault: boolean;
  readonly gatewayRunning: boolean;
  readonly skillCount: number;
  readonly avatar: BotAvatar;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Parses `GET /api/profiles`. Entries without a name are dropped; order is default first, then A-Z. */
export function parseRoster(payload: unknown): ReadonlyArray<Bot> {
  const list = isRecord(payload) && Array.isArray(payload["profiles"]) ? payload["profiles"] : [];
  const bots: Bot[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) continue;
    const name = text(entry["name"]);
    if (!name) continue;
    const display = text(entry["display_name"]);
    bots.push({
      name,
      label: display || name,
      title: text(entry["bot_title"]) || text(entry["description"]),
      model: text(entry["model"]) || null,
      isDefault: entry["is_default"] === true,
      gatewayRunning: entry["gateway_running"] === true,
      skillCount: typeof entry["skill_count"] === "number" ? entry["skill_count"] : 0,
      avatar: avatarFor(name),
    });
  }
  return bots.sort(
    (a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name),
  );
}

export async function fetchRoster(client: GatewayClient): Promise<ReadonlyArray<Bot>> {
  return parseRoster(await client.getJson("/api/profiles"));
}
