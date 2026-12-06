import type { GatewaySnapshot } from "./snapshot.ts";

/**
 * Command-palette entries for the Hermes surfaces. Pure data: `intent` says what to do and the
 * mobile layer maps it to a navigation or a gateway call. No entry exists unless the gateway
 * returned the thing it names, so the palette never lists an empty surface (no kitchen sink).
 */
export type HermesIntent =
  | { readonly type: "open-bot"; readonly bot: string }
  | { readonly type: "open-board" }
  | { readonly type: "open-task"; readonly taskId: string }
  | { readonly type: "routine"; readonly routineId: string; readonly verb: "toggle" | "run-now" };

export interface HermesPaletteEntry {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly searchTerms: ReadonlyArray<string>;
  readonly intent: HermesIntent;
}

const PER_GROUP = 6;

export function hermesPaletteEntries(snapshot: GatewaySnapshot): ReadonlyArray<HermesPaletteEntry> {
  const entries: HermesPaletteEntry[] = [];
  for (const bot of snapshot.roster?.value.slice(0, 12) ?? []) {
    entries.push({
      key: `hermes:bot:${bot.name}`,
      title: `Chat with ${bot.label}`,
      detail: bot.model ?? "bot",
      searchTerms: ["bot", "hermes", "profile", bot.name, bot.label],
      intent: { type: "open-bot", bot: bot.name },
    });
  }
  const columns = snapshot.board?.value ?? [];
  const taskCount = columns.reduce((n, c) => n + c.tasks.length, 0);
  if (taskCount > 0) {
    entries.push({
      key: "hermes:board",
      title: "Kanban board",
      detail: `${taskCount} tasks`,
      searchTerms: ["kanban", "board", "tasks", "hermes"],
      intent: { type: "open-board" },
    });
    const needsYou = columns
      .filter((c) => c.name === "blocked" || c.name === "review")
      .flatMap((c) => c.tasks)
      .slice(0, PER_GROUP);
    for (const task of needsYou) {
      entries.push({
        key: `hermes:task:${task.id}`,
        title: task.title,
        detail: `${task.status}${task.assignee ? ` · ${task.assignee}` : ""}`,
        searchTerms: ["task", "kanban", task.id, task.status, task.assignee ?? ""],
        intent: { type: "open-task", taskId: task.id },
      });
    }
  }
  for (const routine of snapshot.routines?.value.slice(0, PER_GROUP * 2) ?? []) {
    entries.push({
      key: `hermes:routine:${routine.id}:toggle`,
      title: `${routine.paused ? "Resume" : "Pause"} routine ${routine.name}`,
      detail: routine.schedule,
      searchTerms: ["routine", "cron", routine.name, routine.id, routine.profile ?? ""],
      intent: { type: "routine", routineId: routine.id, verb: "toggle" },
    });
    entries.push({
      key: `hermes:routine:${routine.id}:run`,
      title: `Run routine ${routine.name} now`,
      detail: routine.schedule,
      searchTerms: ["routine", "cron", "run", routine.name, routine.id],
      intent: { type: "routine", routineId: routine.id, verb: "run-now" },
    });
  }
  return entries;
}
