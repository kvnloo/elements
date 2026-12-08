import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const kit = vi.hoisted(() => ({
  loads: 0,
  fail: false,
  webViewHtml: [] as string[],
}));

vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useColorScheme: () => "dark",
}));
vi.mock("react-native-webview", () => ({
  WebView: ({ source }: { source: { html: string } }) => {
    kit.webViewHtml.push(source.html);
    return <div data-testid="webview" />;
  },
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("@openuidev/react-lang", () => ({ defineComponent: (def: unknown) => def }));
vi.mock("@t3tools/z0-openui/openui-kit-card-document", () => {
  kit.loads += 1;
  if (kit.fail) throw new Error("chunk failed");
  return {
    KIT_REVISION: "abcdef1234567",
    kitCardsDocument: (cards: unknown[], scheme: string) =>
      `<html>${scheme}/${cards.length}</html>`,
  };
});

import { EphemeralCards } from "./OpenUiKitCards";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("renders a titled placeholder first, then the WebView once the kit document loads", async () => {
  const Panel = (EphemeralCards as unknown as { component: (p: { props: unknown }) => ReactNode })
    .component;
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    expect(kit.loads).toBe(0);
    await act(async () =>
      root.render(<Panel props={{ title: "Board", cards: [{ kind: "kpi" }] }} />),
    );
    expect(container.textContent).toContain("Board");
    expect(container.querySelector("[data-testid=webview]")).not.toBeNull();
    expect(kit.webViewHtml.at(-1)).toBe("<html>dark/1</html>");
    expect(container.textContent).toContain("ephemeral-ui abcdef1");
    expect(kit.loads).toBe(1);
  } finally {
    await act(async () => root.unmount());
  }
});
