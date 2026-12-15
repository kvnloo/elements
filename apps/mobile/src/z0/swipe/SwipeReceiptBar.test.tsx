import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const rn = vi.hoisted(() => ({ fontScale: 1 }));

type Style = Record<string, unknown> | ((state: { pressed: boolean }) => Record<string, unknown>);
type NativeProps = {
  children?: ReactNode;
  style?: Style;
  testID?: string;
  accessibilityLabel?: string;
};

const resolve = (style: Style | undefined) =>
  typeof style === "function" ? style({ pressed: false }) : (style ?? {});

vi.mock("react-native", () => ({
  View: ({ children, style, testID }: NativeProps) => (
    <div data-testid={testID} data-style={JSON.stringify(resolve(style))}>
      {children}
    </div>
  ),
  Pressable: ({ children, style, accessibilityLabel }: NativeProps) => (
    <div
      data-interactive="true"
      data-label={accessibilityLabel}
      data-style={JSON.stringify(resolve(style))}
    >
      {children}
    </div>
  ),
  useWindowDimensions: () => ({ fontScale: rn.fontScale, width: 411, height: 900, scale: 2.625 }),
}));
vi.mock("react-native-reanimated", () => {
  const chain = { duration: () => chain };
  return {
    default: {
      View: ({ children, testID }: NativeProps) => <div data-testid={testID}>{children}</div>,
    },
    FadeInDown: chain,
    FadeOut: chain,
  };
});
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {}, themeAppearance: "dark" }),
}));
vi.mock("../../lib/mobileTheme", () => ({
  flattenThemeColor: () => "#101010",
  themeColorWithAlpha: () => "rgba(16,16,16,0.94)",
  themeColorWithContrast: () => "#ffffff",
}));

import { RECEIPT_TOUCH } from "./receiptLayout";
import { SwipeReceiptBar } from "./SwipeReceiptBar";
import { resetSwipeReceipts, showReceipt } from "./swipeReceipt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const snooze = {
  text: "Snoozed In 1 hour",
  undo: () => {},
  retimes: ["In 3 hours", "This evening", "Tomorrow"].map((label) => ({
    id: label,
    label,
    apply: () => {},
  })),
};

async function render() {
  const root = document.createElement("div");
  await act(async () => createRoot(root).render(<SwipeReceiptBar />));
  return root;
}

const style = (node: Element | null) => JSON.parse(node?.getAttribute("data-style") ?? "{}");

afterEach(() => {
  rn.fontScale = 1;
  resetSwipeReceipts();
});

describe("SwipeReceiptBar layout", () => {
  for (const fontScale of [0.65, 1]) {
    it(`${fontScale}x keeps chips inline in the single compact header row`, async () => {
      rn.fontScale = fontScale;
      showReceipt(snooze);
      const root = await render();
      const header = root.querySelector('[data-testid="z0-swipe-receipt-header"]');
      expect(header?.querySelector('[data-testid="z0-swipe-receipt-retimes"]')).not.toBeNull();
      expect(style(header).flexDirection).toBe("row");
    });
  }

  it("2.0x moves the chips to their own full-width wrapping row under the header", async () => {
    rn.fontScale = 2;
    showReceipt(snooze);
    const root = await render();
    const header = root.querySelector('[data-testid="z0-swipe-receipt-header"]');
    const retimes = root.querySelector('[data-testid="z0-swipe-receipt-retimes"]');
    expect(retimes).not.toBeNull();
    expect(header?.contains(retimes)).toBe(false);
    expect(style(retimes)).toMatchObject({ flexDirection: "row", flexWrap: "wrap", gap: 6 });
    expect(style(retimes).flex).toBeUndefined();
    // Header keeps status text and Undo only.
    expect(
      [...(header?.querySelectorAll('[data-interactive="true"]') ?? [])].map((n) =>
        n.getAttribute("data-label"),
      ),
    ).toEqual(["Undo"]);
    expect(header?.compareDocumentPosition(retimes as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  for (const fontScale of [0.65, 1, 2]) {
    it(`${fontScale}x: Undo and every retime chip keep a literal 44dp target`, async () => {
      rn.fontScale = fontScale;
      showReceipt(snooze);
      const root = await render();
      const buttons = [...root.querySelectorAll('[data-interactive="true"]')];
      expect(buttons.map((n) => n.getAttribute("data-label"))).toEqual(
        expect.arrayContaining(["Undo", "In 3 hours", "This evening", "Tomorrow"]),
      );
      for (const button of buttons) {
        expect(style(button).minHeight).toBeGreaterThanOrEqual(RECEIPT_TOUCH);
        expect(style(button).minWidth).toBeGreaterThanOrEqual(RECEIPT_TOUCH);
      }
      expect(Math.floor(RECEIPT_TOUCH * 2.625) / 2.625).toBeGreaterThanOrEqual(44);
    });
  }

  it("a settle receipt at 2.0x stays one compact row with Undo", async () => {
    rn.fontScale = 2;
    showReceipt({ text: "Settled", undo: () => {}, retimes: [] });
    const root = await render();
    expect(root.querySelector('[data-testid="z0-swipe-receipt-retimes"]')).toBeNull();
    expect(root.querySelectorAll('[data-interactive="true"]')).toHaveLength(1);
  });
});
