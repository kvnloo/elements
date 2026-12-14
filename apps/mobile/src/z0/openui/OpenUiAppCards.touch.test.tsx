import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const rn = vi.hoisted(() => ({ scheme: "dark" as "dark" | "light" }));

type Style = Record<string, unknown> | ((state: { pressed: boolean }) => Record<string, unknown>);
type NativeProps = {
  children?: ReactNode;
  style?: Style;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessible?: boolean;
};

const resolve = (style: Style | undefined) =>
  typeof style === "function" ? style({ pressed: false }) : (style ?? {});

vi.mock("react-native", () => ({
  View: ({ children, style, accessible, accessibilityLabel }: NativeProps) => (
    <div
      data-accessible={accessible ? "true" : undefined}
      data-label={accessibilityLabel}
      data-style={JSON.stringify(resolve(style))}
    >
      {children}
    </div>
  ),
  Text: ({ children }: NativeProps) => <span>{children}</span>,
  Pressable: ({ children, style, accessibilityRole, accessibilityLabel }: NativeProps) => (
    <div
      data-interactive="true"
      data-role={accessibilityRole}
      data-label={accessibilityLabel}
      data-style={JSON.stringify(resolve(style))}
    >
      {children}
    </div>
  ),
  Linking: { openURL: () => Promise.resolve() },
  Platform: { OS: "ios" },
  useColorScheme: () => rn.scheme,
}));
vi.mock("react-native-svg", () => {
  const Stub = ({ children }: { children?: ReactNode }) => <svg>{children}</svg>;
  return { default: Stub, Path: Stub, Circle: Stub, G: Stub, Rect: Stub, Image: Stub };
});
vi.mock("react-native-reanimated", () => {
  const chain = { duration: () => chain, reduceMotion: () => chain };
  return {
    default: { View: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
    FadeInDown: chain,
    ReduceMotion: { System: "system" },
  };
});
vi.mock("expo-image", () => ({ Image: () => <img alt="" /> }));
vi.mock("./useOpenUiCardFonts", () => ({ useOpenUiCardFontStyle: () => ({}) }));

import { MailListCard } from "./MailListCard";
import { PullRequestCard } from "./PullRequestCard";
import { RouteCard } from "./RouteCard";
import { MIN_TOUCH } from "./appCardInk";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CARDS = {
  mail: (
    <MailListCard
      props={{
        query: "invoice",
        messages: [
          { from: "Ada", subject: "Receipt", snippet: "Paid", time: "9:41", unread: true },
          {
            from: "Grace",
            subject: "Plans",
            snippet: "See attached",
            time: "Mon",
            unread: false,
            attachment: "plan.pdf",
          },
        ],
      }}
    />
  ),
  route: (
    <RouteCard
      props={{
        origin: "Home",
        destination: "Work",
        mode: "drive",
        minutes: 18,
        distance: "7 mi",
        steps: ["Head north", "Turn left", "Arrive"],
      }}
    />
  ),
  pr: (
    <PullRequestCard
      props={{
        number: 7,
        title: "Fix touch targets",
        state: "open",
        head: "fix/touch",
        base: "staging",
        conflicts: 0,
        checks: [
          { name: "Tests", status: "pass", detail: "" },
          { name: "Lint", status: "fail", detail: "1 error" },
          { name: "Build", status: "running", detail: "" },
        ],
      }}
    />
  ),
} as const;

type Control = { label: string; role: string; style: Record<string, unknown> };

async function controls(card: ReactNode): Promise<{ list: Control[]; root: HTMLElement }> {
  const root = document.createElement("div");
  await act(async () => createRoot(root).render(card));
  const list = [...root.querySelectorAll<HTMLElement>('[data-interactive="true"]')].map((node) => ({
    label: node.dataset.label ?? "",
    role: node.dataset.role ?? "",
    style: JSON.parse(node.dataset.style ?? "{}") as Record<string, unknown>,
  }));
  return { list, root };
}

const height = (style: Record<string, unknown>) =>
  Math.max(Number(style.minHeight ?? 0), Number(style.height ?? 0));

afterEach(() => {
  rn.scheme = "dark";
});

describe("OpenUI app-card controls are at least 44dp", () => {
  it.each(Object.entries(CARDS))("%s: every interactive control", async (_name, card) => {
    for (const scheme of ["dark", "light"] as const) {
      rn.scheme = scheme;
      const { list } = await controls(card);
      expect(list.length).toBeGreaterThan(0);
      for (const control of list) {
        expect(height(control.style), `${control.label} (${scheme})`).toBeGreaterThanOrEqual(
          MIN_TOUCH,
        );
      }
    }
  });

  it("names every control the Z0CardGallery #bottom audit flagged", async () => {
    const seen = new Map<string, Control>();
    for (const card of Object.values(CARDS)) {
      for (const control of (await controls(card)).list) seen.set(control.label, control);
    }
    for (const label of ["Open in Gmail", "Next step", "Open in Maps", "Start", "Open on GitHub"]) {
      expect(seen.get(label), label).toBeDefined();
    }
  });

  it("icon-only step buttons are at least 44dp wide too", async () => {
    const { list } = await controls(CARDS.route);
    const steps = list.filter((c) => c.label === "Previous step" || c.label === "Next step");
    expect(steps).toHaveLength(2);
    for (const step of steps) {
      expect(
        Number(step.style.minWidth ?? step.style.width ?? 0),
        step.label,
      ).toBeGreaterThanOrEqual(MIN_TOUCH);
    }
  });

  it("a check with no log is a status line, not a button", async () => {
    const { list, root } = await controls(CARDS.pr);
    const labels = list.map((c) => c.label);
    expect(labels).not.toContain("Tests: pass");
    expect(labels).not.toContain("Build: running");
    expect(labels).toContain("Lint: fail");
    expect(root.querySelector('[data-label="Tests: pass"]')?.getAttribute("data-accessible")).toBe(
      "true",
    );
  });
});
