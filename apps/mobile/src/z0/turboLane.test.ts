import { describe, expect, it } from "vite-plus/test";

import { laneContext } from "./turboLane";

describe("laneContext", () => {
  it("asks for the turbo lane only when the toggle is on", () => {
    expect(laneContext(true)).toEqual({ lane_mode: "turbo" });
    expect(laneContext(false)).toEqual({});
  });
});
