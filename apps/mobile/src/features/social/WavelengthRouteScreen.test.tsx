import { EnvironmentId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { Children, open, save, refresh, playbook } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  open: vi.fn(async (_url: string) => {}),
  save: vi.fn(),
  refresh: vi.fn(),
  playbook: vi.fn(),
}));
vi.mock("react-native", () => ({
  Linking: { openURL: open },
  View: Children,
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    onSelect,
  }: {
    options: { value: string; label: string }[];
    onSelect: (tab: string) => void;
  }) =>
    options.map(({ value, label }) => (
      <button key={value} onClick={() => onSelect(value)}>
        {label}
      </button>
    )),
}));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("../settings/components/SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("../settings/components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({
    value,
    onValueChange,
  }: {
    value: boolean;
    onValueChange: (checked: boolean) => void;
  }) => <button onClick={() => onValueChange(!value)}>Playbooks</button>,
}));
vi.mock("../settings/useSettingsBottomPadding", () => ({ useSettingsBottomPadding: () => 0 }));
vi.mock("../settings/settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: [
      { environmentId: "a", label: "Desktop" },
      { environmentId: "b", label: "Laptop" },
    ],
  }),
}));
vi.mock("./CollaboratorAvatarButton", () => ({ CollaboratorTrigger: Children }));
vi.mock("../../state/preferences", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    mobilePreferencesAtom: Atom.make(AsyncResult.success({ showWavelengthPlaybooks: false })),
    saveMobilePreferences: {},
  };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => save }));
vi.mock("../../state/social", () => ({
  socialEnvironment: {
    playbook,
    feed: ({ environmentId }: { environmentId: string }) => ({
      owed:
        environmentId === "a"
          ? [
              {
                who: "alice",
                repo: "org/widget",
                threadUrl: "https://github.com/org/widget/issues/2",
              },
            ]
          : [],
      pulse: null,
      radar: [{ repo: "org/new", stars: 10, score: 7, description: "Demo", discoveredAt: "" }],
    }),
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (data: unknown) => ({ data, error: null, refresh, isPending: false }),
}));

import { WavelengthRouteScreen } from "./WavelengthRouteScreen";
import { RepoPlaybook } from "./RepoPlaybook";

it("keeps replies scoped to one environment, opens Radar and honors disabled playbooks", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const tap = async (text: string) => {
    const button = Array.from(container.querySelectorAll("button")).find((node) =>
      node.textContent?.includes(text),
    );
    expect(button).toBeDefined();
    await act(async () => {
      button?.click();
    });
  };
  try {
    await act(async () =>
      root.render(
        <>
          <WavelengthRouteScreen />
          <RepoPlaybook environmentId={EnvironmentId.make("a")} repo="org/widget" />
        </>,
      ),
    );
    expect(playbook).not.toHaveBeenCalled();
    await tap("Playbooks");
    expect(save).toHaveBeenCalledWith({ showWavelengthPlaybooks: true });
    await tap("org/widget #2");
    expect(open).toHaveBeenCalledWith("https://github.com/org/widget/issues/2");
    await tap("Laptop");
    expect(container.textContent).not.toContain("alice");
    expect(container.textContent).toContain("caught up");
    await tap("Pulse");
    expect(container.textContent).toContain("Couldn’t load Pulse");
    await tap("Radar");
    await tap("org/new");
    expect(open).toHaveBeenCalledWith("https://github.com/org/new");
    await tap("Refresh");
    expect(refresh).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
