import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type NativeProps = { children?: ReactNode };

// Every mocked RN host renders one element tagged data-host, so counting them counts native views.
vi.mock("react-native", () => ({
  View: ({ children }: NativeProps) => <div data-host="View">{children}</div>,
}));
vi.mock("react-native-svg", () => {
  const host = (name: string) =>
    function Host({ children }: NativeProps) {
      return <div data-host={name}>{children}</div>;
    };
  return {
    Svg: host("Svg"),
    Path: host("Path"),
    Defs: host("Defs"),
    LinearGradient: host("LinearGradient"),
    Stop: host("Stop"),
  };
});
vi.mock("expo-image", () => ({ Image: () => <div data-host="Image" /> }));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("./ui/AppText", () => ({
  AppText: ({ children }: NativeProps) => <div data-host="Text">{children}</div>,
}));

import { ProviderInstanceIcon } from "./ProviderIcon";

let container: HTMLElement | null = null;
afterEach(() => {
  container?.remove();
  container = null;
});

function hostCount(node: ReactNode): number {
  container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => root.render(node));
  const count = container.querySelectorAll("[data-host]").length;
  act(() => root.unmount());
  return count;
}

describe("ProviderInstanceIcon host views", () => {
  it("renders a Claude logo as View + Svg + Path with no extra opacity wrapper (was 4 hosts)", () => {
    expect(
      hostCount(<ProviderInstanceIcon provider="claudeAgent" displayName="Claude" size={14} />),
    ).toBe(3);
  });

  it("keeps the badge wrapper only when a badge is shown", () => {
    const withBadge = hostCount(
      <ProviderInstanceIcon provider="claudeAgent" displayName="Claude" size={14} showBadge />,
    );
    expect(withBadge).toBe(4 + 3);
  });
});
