import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ bottomInset: 0, clearance: undefined as number | undefined }));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: state.bottomInset }),
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabControls: () =>
    state.clearance === undefined ? null : { bottomClearance: state.clearance },
}));

import { useSettingsBottomPadding } from "./useSettingsBottomPadding";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function readPadding(): number {
  let value = -1;
  function Probe() {
    value = useSettingsBottomPadding();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  act(() => root.unmount());
  return value;
}

describe("useSettingsBottomPadding", () => {
  beforeEach(() => {
    state.bottomInset = 0;
    state.clearance = undefined;
  });

  it("falls back to the safe area plus breathing room without a workspace", () => {
    expect(readPadding()).toBe(36);
    state.bottomInset = 30;
    expect(readPadding()).toBe(48);
  });

  it("never drops below the floating tab bar clearance", () => {
    state.clearance = 120;
    expect(readPadding()).toBe(120);
    state.clearance = 10;
    expect(readPadding()).toBe(36);
  });
});
