import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import { afterLaunchSettled } from "./afterLaunchSettled";

describe("afterLaunchSettled", () => {
  it("does not evaluate the module while the launch is unsettled", () => {
    const load = vi.fn(() => () => createElement("i"));
    const Host = afterLaunchSettled(load, () => false);
    expect(renderToString(createElement(Host))).toBe("");
    expect(load).not.toHaveBeenCalled();
  });

  it("evaluates the module once the launch has settled, and only once", () => {
    const load = vi.fn(() => () => createElement("i"));
    const Host = afterLaunchSettled(load, () => true);
    expect(renderToString(createElement(Host))).toBe("<i></i>");
    renderToString(createElement(Host));
    expect(load).toHaveBeenCalledOnce();
  });
});
