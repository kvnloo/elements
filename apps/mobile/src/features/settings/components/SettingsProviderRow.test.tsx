import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Boxed = { children?: ReactNode; className?: string };

vi.mock("gt-react-native", () => ({ useGT: () => (s: TemplateStringsArray) => s.join("") }));
vi.mock("react-native", () => ({
  View: ({ children, className }: Boxed) => <div className={className}>{children}</div>,
  Pressable: ({ children, className }: Boxed) => <button className={className}>{children}</button>,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children, className, numberOfLines }: Boxed & { numberOfLines?: number }) => (
    <span className={className} data-lines={numberOfLines}>
      {children}
    </span>
  ),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => <i data-chevron /> }));
vi.mock("../../../components/ui/ThemedSwitch", () => ({ ThemedSwitch: () => <i data-switch /> }));
vi.mock("../../connection/ConnectionStatusDot", () => ({ ConnectionStatusDot: () => null }));

import { SettingsProviderRow } from "./SettingsProviderRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

function render(unavailable: boolean): HTMLElement {
  host = document.createElement("div");
  root = createRoot(host);
  act(() => {
    root!.render(
      <SettingsProviderRow
        icon={<i data-icon />}
        label="GitLab"
        description="Not available on this server: install glab"
        ready={false}
        separated
        unavailable={unavailable}
      />,
    );
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host = null;
});

const hasOpacity = (el: Element) => /(^|\s)opacity-\d+/.test(el.getAttribute("class") ?? "");

describe("SettingsProviderRow description", () => {
  it("never clamps the description, so install hints are not cut mid-command (R36 P1-2)", () => {
    const el = render(true);
    const description = [...el.querySelectorAll("span")].find((n) =>
      n.textContent?.startsWith("Not available"),
    );
    expect(description).toBeDefined();
    expect(description!.hasAttribute("data-lines")).toBe(false);
  });
});

describe("SettingsProviderRow unavailable", () => {
  it("never dims text with opacity (R36: muted description measured 3.41:1 on light)", () => {
    const el = render(true);
    const withText = [...el.querySelectorAll("*")].filter((n) => n.textContent?.trim());
    // No element that contains text may carry an opacity class, so text stays full-strength.
    expect(withText.filter(hasOpacity)).toEqual([]);
  });

  it("keeps a clear disabled hierarchy: dimmed mark, muted medium label, no switch, no chevron", () => {
    const el = render(true);
    expect(el.querySelector("[data-icon]")?.parentElement?.getAttribute("class")).toContain(
      "opacity-60",
    );
    const label = [...el.querySelectorAll("span")].find((s) => s.textContent === "GitLab");
    expect(label?.getAttribute("class")).toContain("text-foreground-muted");
    expect(label?.getAttribute("class")).toContain("font-t3-medium");
    expect(label?.getAttribute("class")).not.toContain("font-t3-bold");
    expect(el.querySelector("[data-switch]")).toBeNull();
    expect(el.querySelector("[data-chevron]")).toBeNull();
  });

  it("leaves available rows unchanged: bold foreground label, no opacity anywhere", () => {
    const el = render(false);
    const label = [...el.querySelectorAll("span")].find((s) => s.textContent === "GitLab");
    expect(label?.getAttribute("class")).toContain("font-t3-bold");
    expect(label?.getAttribute("class")).toContain("text-foreground");
    expect(label?.getAttribute("class")).not.toContain("text-foreground-muted");
    expect([...el.querySelectorAll("*")].filter(hasOpacity)).toEqual([]);
  });
});
