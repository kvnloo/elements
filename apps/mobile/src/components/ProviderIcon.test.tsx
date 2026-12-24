import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

// Every host element stands in for one RN/SVG node; opacity is surfaced as data-opacity.
const hosts = vi.hoisted(() => {
  const host =
    (name: string) => (props: { children?: unknown; style?: { opacity?: number } | undefined }) =>
      createElementHost(name, props);
  const createElementHost = (
    name: string,
    props: { children?: unknown; style?: { opacity?: number } | undefined },
  ) => ({
    $$typeof: Symbol.for("react.transitional.element"),
    type: "div",
    key: null,
    props: {
      "data-host": name,
      "data-opacity": props.style?.opacity,
      children: props.children,
    },
    _owner: null,
  });
  return { host };
});

vi.mock("react-native", () => ({ View: hosts.host("View") }));
vi.mock("react-native-svg", () => ({
  Svg: hosts.host("Svg"),
  Path: hosts.host("Path"),
  Defs: hosts.host("Defs"),
  LinearGradient: hosts.host("LinearGradient"),
  Stop: hosts.host("Stop"),
}));
vi.mock("expo-image", () => ({ Image: hosts.host("Image") }));
vi.mock("./ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span data-host="Text">{children}</span>,
}));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));

import { ProviderInstanceIcon } from "./ProviderIcon";

function render(node: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(createElement("div", null, node)));
  const hostsFound = [...container.querySelectorAll("[data-host]")].map((el) => ({
    host: el.getAttribute("data-host"),
    opacity: el.getAttribute("data-opacity"),
  }));
  act(() => root.unmount());
  return hostsFound;
}

it("dims a plain provider icon on its own root without wrapper views", () => {
  const found = render(<ProviderInstanceIcon provider="claudeAgent" displayName="Claude" />);
  expect(found.filter((entry) => entry.host === "View")).toHaveLength(0);
  expect(found[0]).toEqual({ host: "Svg", opacity: "0.6" });
  expect(found.map((entry) => entry.host)).toEqual(["Svg", "Path"]);
});

it("keeps one positioned anchor view only when the badge shows", () => {
  const found = render(
    <ProviderInstanceIcon provider="claudeAgent" displayName="Claude" showBadge />,
  );
  expect(found.map((entry) => entry.host)).toEqual(["View", "Svg", "Path", "View", "View", "Text"]);
  expect(found[1]).toEqual({ host: "Svg", opacity: "0.6" });
});
