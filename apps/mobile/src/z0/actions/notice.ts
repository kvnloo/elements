import { createStore } from "../store";
import { runZ0Action, type Z0ActionId, type Z0ActionResult } from "./z0Action";

/** The last Click or Text action outcome, shown as a pill by `Z0ActionHost`. Voice speaks instead. */
export const z0ActionNotice = createStore<{ readonly id: number; readonly text: string } | null>(
  null,
);

let noticeId = 0;

/** Click and Text surfaces: run the action and show what happened. */
export function runZ0ActionVisibly(id: Z0ActionId, raw: Record<string, unknown>): Z0ActionResult {
  const result = runZ0Action(id, raw);
  z0ActionNotice.set({ id: ++noticeId, text: result.say });
  return result;
}
