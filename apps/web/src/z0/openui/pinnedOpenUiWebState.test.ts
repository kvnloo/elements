import { describe, expect, it } from "vite-plus/test";

import {
  createPinnedOpenUiWebState,
  MAX_PINNED_OPENUI_WEB,
  pinnedOpenUiWebReducer,
  selectPinnedScopeState,
} from "./pinnedOpenUiWebState.ts";

describe("pinnedOpenUiWebReducer", () => {
  it("isolates pinned items per thread scope and bounds capacity", () => {
    let state = createPinnedOpenUiWebState();
    state = pinnedOpenUiWebReducer(state, {
      type: "pin",
      scopeKey: "thread-a",
      code: "code-1",
      kind: "openui-v2",
      label: "Metrics board",
    });
    state = pinnedOpenUiWebReducer(state, {
      type: "pin",
      scopeKey: "thread-b",
      code: "code-b",
      kind: "z0-swarm",
      label: "Swarm topology",
    });

    expect(selectPinnedScopeState(state, "thread-a").items).toHaveLength(1);
    expect(selectPinnedScopeState(state, "thread-b").items).toHaveLength(1);
    expect(selectPinnedScopeState(state, "thread-a").items[0]?.label).toBe("Metrics board");
    expect(selectPinnedScopeState(state, "thread-b").items[0]?.label).toBe("Swarm topology");

    // Re-pinning an already-pinned card focuses/expands it instead of duplicating.
    const firstId = selectPinnedScopeState(state, "thread-a").items[0]!.id;
    state = pinnedOpenUiWebReducer(state, {
      type: "pin",
      scopeKey: "thread-a",
      code: "code-1",
      kind: "openui-v2",
    });
    expect(selectPinnedScopeState(state, "thread-a").items).toHaveLength(1);
    expect(selectPinnedScopeState(state, "thread-a").expandedId).toBe(firstId);

    // Capacity is capped at MAX_PINNED_OPENUI_WEB per thread.
    for (let i = 2; i <= MAX_PINNED_OPENUI_WEB + 2; i += 1) {
      state = pinnedOpenUiWebReducer(state, {
        type: "pin",
        scopeKey: "thread-a",
        code: `code-${i}`,
        kind: "openui-v1",
      });
    }
    const scopeA = selectPinnedScopeState(state, "thread-a");
    expect(scopeA.items).toHaveLength(MAX_PINNED_OPENUI_WEB);

    // Toggling and unpinning leave thread-b untouched.
    const secondId = scopeA.items[0]!.id;
    state = pinnedOpenUiWebReducer(state, {
      type: "toggle",
      scopeKey: "thread-a",
      id: secondId,
    });
    expect(selectPinnedScopeState(state, "thread-a").expandedId).toBe(secondId);

    state = pinnedOpenUiWebReducer(state, {
      type: "unpin",
      scopeKey: "thread-a",
      id: secondId,
    });
    expect(selectPinnedScopeState(state, "thread-a").expandedId).toBeNull();
    expect(selectPinnedScopeState(state, "thread-b").items).toHaveLength(1);
  });
});
