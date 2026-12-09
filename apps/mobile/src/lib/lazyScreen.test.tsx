import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { lazyScreen } from "./lazyScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render(element: React.ReactElement) {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(element));
  return { container, root };
}

it("does not load the screen module until it first renders, and loads it once", () => {
  const load = vi.fn(() => (props: { readonly label: string }) => <p>{props.label}</p>);
  const Screen = lazyScreen(load);
  expect(load).not.toHaveBeenCalled();

  const first = render(<Screen label="one" />);
  expect(first.container.textContent).toBe("one");
  const second = render(<Screen label="two" />);
  expect(second.container.textContent).toBe("two");
  expect(load).toHaveBeenCalledTimes(1);
  act(() => {
    first.root.unmount();
    second.root.unmount();
  });
});
