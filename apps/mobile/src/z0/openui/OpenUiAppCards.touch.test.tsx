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
  Text: ({ children, numberOfLines }: NativeProps & { numberOfLines?: number }) => (
    <span data-lines={numberOfLines}>{children}</span>
  ),
  Pressable: ({
    children,
    style,
    accessibilityRole,
    accessibilityLabel,
    disabled,
  }: NativeProps & { disabled?: boolean }) => (
    <div
      data-interactive="true"
      data-disabled={disabled ? "true" : undefined}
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
import { RideOptionsCard } from "./RideOptionsCard";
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
  ride: (
    <RideOptionsCard
      props={{
        app: "uber",
        pickup: "Ferry Building",
        dropoff: "Embarcadero",
        options: [
          { name: "UberX", minutes: 4, price: "$31.20", seats: 4 },
          { name: "Comfort", minutes: 6, price: "$38.90", seats: 4, arrival: "9:42" },
        ],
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

  it("MIN_TOUCH survives 420dpi (2.625x) pixel flooring at >= 44.0dp", () => {
    expect(MIN_TOUCH).toBeGreaterThanOrEqual(45);
    expect(Math.floor(MIN_TOUCH * 2.625) / 2.625).toBeGreaterThanOrEqual(44);
  });

  it("PullRequestCard footer wraps and its status text is not clipped to one line", async () => {
    const { root } = await controls(CARDS.pr);
    const button = root.querySelector('[data-label="Open on GitHub"]')!;
    const footer = button.parentElement!;
    expect(JSON.parse(footer.dataset.style!)).toMatchObject({ flexWrap: "wrap" });
    const group = footer.firstElementChild as HTMLElement;
    expect(JSON.parse(group.dataset.style!)).toMatchObject({
      flexGrow: 1,
      flexShrink: 1,
      minWidth: 180,
    });
    const spans = [...group.querySelectorAll("span")];
    expect(spans.length).toBeGreaterThanOrEqual(2);
    for (const span of spans) expect(span.dataset.lines, span.textContent ?? "").toBeUndefined();
  });

  it("RouteCard defaults to step 0 with Previous disabled", async () => {
    const { root } = await controls(CARDS.route);
    expect(root.querySelector('[data-label="Previous step"]')!.getAttribute("data-disabled")).toBe(
      "true",
    );
    expect(root.querySelector('[data-label="Next step"]')!.getAttribute("data-disabled")).toBe(
      null,
    );
  });

  it("RouteCard initialStep=1 enables both Previous and Next; out-of-range clamps", async () => {
    const base = {
      origin: "Home",
      destination: "Work",
      mode: "drive",
      minutes: 18,
      distance: "7 mi",
    } as const;
    const steps = ["Head north", "Turn left", "Arrive"];
    const state = async (initialStep: number) => {
      const { root } = await controls(<RouteCard props={{ ...base, steps, initialStep }} />);
      return [
        root.querySelector('[data-label="Previous step"]')!.getAttribute("data-disabled"),
        root.querySelector('[data-label="Next step"]')!.getAttribute("data-disabled"),
        root.textContent ?? "",
      ] as const;
    };
    const mid = await state(1);
    expect([mid[0], mid[1]]).toEqual([null, null]);
    expect(mid[2]).toContain("2 / 3");
    const high = await state(99);
    expect([high[0], high[1]]).toEqual([null, "true"]);
  });

  it("RouteCard step box wraps: step group keeps >= 180dp, pager cluster holds both step buttons", async () => {
    const { root } = await controls(CARDS.route);
    const prev = root.querySelector('[data-label="Previous step"]') as HTMLElement;
    const pager = prev.parentElement!;
    expect(JSON.parse(pager.dataset.style!)).toMatchObject({
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    });
    expect(pager.querySelector('[data-label="Next step"]')).not.toBeNull();
    const box = pager.parentElement!;
    expect(JSON.parse(box.dataset.style!)).toMatchObject({ flexWrap: "wrap" });
    expect(JSON.parse((box.firstElementChild as HTMLElement).dataset.style!)).toMatchObject({
      flexDirection: "row",
      gap: 10,
      flexGrow: 1,
      flexShrink: 1,
      minWidth: 180,
    });
  });

  it("RideOptionsCard rows grow (minHeight, not a fixed height) and keep the name unshrunk", async () => {
    const { list, root } = await controls(CARDS.ride);
    const rows = list.filter((c) => c.role === "button");
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const row of rows) {
      expect(row.style.height, row.label).toBeUndefined();
      expect(Number(row.style.minHeight)).toBeGreaterThanOrEqual(64);
      expect(Number(row.style.paddingVertical)).toBeGreaterThanOrEqual(8);
    }
    const name = [...root.querySelectorAll("span")].find((s) => s.textContent === "UberX")!;
    expect(name.dataset.lines).toBeUndefined();
    expect(JSON.parse(name.dataset.style ?? "{}")).not.toHaveProperty("flexShrink");
    const meta = [...root.querySelectorAll("span")].find(
      (s) => s.textContent === "Cheapest",
    )!.parentElement!;
    expect(JSON.parse(meta.dataset.style!)).toMatchObject({ flexWrap: "wrap" });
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
