import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Env = {
  environmentId: string;
  label: string;
  connection: { phase: string };
  serverConfig: {
    environment: { capabilities: Record<string, boolean> };
    managedPolicy?: undefined;
    settings: { agentFeedback: { mode: string } };
  } | null;
};

const { state, passthrough } = vi.hoisted(() => ({
  state: { environments: [] as unknown[] },
  passthrough: ({ children }: { children?: unknown }) => (children ?? null) as never,
}));

vi.mock("gt-react-native", () => ({
  useGT:
    () =>
    (strings: unknown, ...values: unknown[]) =>
      Array.isArray(strings)
        ? (strings as string[]).reduce((out, s, i) => out + s + (i < values.length ? "{}" : ""), "")
        : typeof strings === "string"
          ? strings
          : JSON.stringify(strings),
  useMessages: () => (m: string) => m,
  msg: (s: string) => s,
  T: passthrough,
}));
vi.mock("react-native", () => ({ View: passthrough }));
vi.mock("../../components/ui/Button", () => ({ Button: passthrough }));
vi.mock("../../components/ui/AppText", () => ({ AppText: passthrough }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: passthrough }));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: passthrough }));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ environments: state.environments }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsWithScope: (e: unknown[]) => new Set(e.map((x) => (x as Env).environmentId)),
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("../../state/server", () => ({ serverEnvironment: { updateSettings: {} } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => () => undefined }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({}) }));
vi.mock("effect/reactivity", () => ({ AsyncResult: {} }));
vi.mock("@t3tools/client-runtime/state/shared-settings", () => ({
  supportsSharedSettingsSync: () => false,
}));
vi.mock("./components/AutoSettleDaysField", () => ({ AutoSettleDaysField: () => null }));
vi.mock("./components/SettingsSection", () => ({
  SettingsSection: ({ title, children }: { title?: ReactNode; children?: ReactNode }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({ label }: { label: string }) => <div data-row>{label}</div>,
}));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: passthrough }));
vi.mock("./autoSettleSettingsSync", () => ({ planAutoSettleSettingsSync: () => null }));
vi.mock("./settings-environment-filter", () => ({ useSettingsEnvironmentFilter: () => ({}) }));
vi.mock("./settings-scoped-server", () => ({
  managedSettingReason: () => null,
  resolveMobileSettingsTargets: () => [],
  uniformMobileSetting: () => undefined,
}));
vi.mock("./useSettingsBottomPadding", () => ({ useSettingsBottomPadding: () => 0 }));

import { SettingsLabsRouteScreen } from "./ThreadSettingsSections";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function env(phase: string, capabilities: Record<string, boolean> | null, label = "Studio"): Env {
  return {
    environmentId: label,
    label,
    connection: { phase },
    serverConfig: capabilities
      ? { environment: { capabilities }, settings: { agentFeedback: { mode: "off" } } }
      : null,
  };
}

function render(): string {
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(<SettingsLabsRouteScreen />));
  const html = host.innerHTML;
  act(() => root.unmount());
  return html;
}

describe("SettingsLabsRouteScreen body (r36: blank Labs on staging)", () => {
  beforeEach(() => {
    state.environments = [];
  });

  it("is never blank with no connected machine: it explains why Labs is empty", () => {
    const html = render();
    expect(html).not.toBe("");
    expect(html).toContain("No Labs features available");
  });

  it("is never blank while the machine is still connecting", () => {
    state.environments = [env("connecting", { peerLinks: true })];
    expect(render()).toContain("No Labs features available");
  });

  it("renders the Labs sections for a connected machine that advertises them", () => {
    state.environments = [
      env("connected", { peerLinks: true, fastWorktreeCheckout: true, agentFeedback: true }),
    ];
    const html = render();
    expect(html).not.toContain("No Labs features available");
    expect(html).toContain("Beta: ");
    expect(html).toContain("Agent feedback");
    expect(html).toContain("Studio");
    expect((html.match(/data-row/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});
