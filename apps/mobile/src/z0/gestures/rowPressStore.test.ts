import { describe, expect, it, vi } from "vite-plus/test";

import { rowPress, type RowWheelAction } from "./rowPressStore";

function sampleActions(): readonly RowWheelAction[] {
  return [
    { id: "rename", label: "Auto-rename", icon: "pencil", onSelect: vi.fn() },
    { id: "message", label: "Message here", icon: "bubble.left", onSelect: vi.fn() },
    { id: "pin", label: "Pin", icon: "pin", onSelect: vi.fn() },
    { id: "snooze", label: "Snooze", icon: "clock", onSelect: vi.fn() },
    { id: "archive", label: "Archive", icon: "archivebox", onSelect: vi.fn() },
  ];
}

describe("rowPressStore", () => {
  it("returns to idle cleanly on release without drag when stickyOnMiss is false", () => {
    rowPress.dismiss();
    const actions = sampleActions();
    rowPress.arm({ x: 200, y: 400, holdMs: 380 });
    expect(rowPress.get().phase).toBe("arming");

    rowPress.fire({ center: { x: 200, y: 400 }, isLeft: false, actions });
    expect(rowPress.get().phase).toBe("wheel");

    const picked = rowPress.release({ stickyOnMiss: false });
    expect(picked).toBeNull();
    expect(rowPress.get().phase).toBe("idle");
  });

  it("picks the dragged radial action and resets to idle on release", () => {
    rowPress.dismiss();
    const actions = sampleActions();
    rowPress.arm({ x: 200, y: 400, holdMs: 380 });
    rowPress.fire({ center: { x: 200, y: 400 }, isLeft: false, actions });

    const changed = rowPress.move(112, 400);
    expect(changed).toBe(true);
    expect(rowPress.get().activeIndex).toBeGreaterThanOrEqual(0);

    const picked = rowPress.release({ stickyOnMiss: false });
    expect(picked).not.toBeNull();
    expect(rowPress.get().phase).toBe("idle");
  });

  it("cancels arming cleanly when scroll or swipe takes the gesture", () => {
    rowPress.dismiss();
    rowPress.arm({ x: 200, y: 400, holdMs: 380 });
    rowPress.cancel();
    expect(rowPress.get().phase).toBe("idle");
  });
});
