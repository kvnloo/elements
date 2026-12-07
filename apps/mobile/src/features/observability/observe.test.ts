import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import mobilePackageJson from "../../../package.json";

const configureMock = vi.fn();
const dispatchEventsMock = vi.fn(async () => {});
const reportErrorMock = vi.fn();

const state: { expoConfig: Record<string, unknown> } = {
  expoConfig: {},
};

vi.mock("expo-constants", () => ({
  default: {
    get expoConfig() {
      return state.expoConfig;
    },
  },
}));

vi.mock("expo-observe", () => ({
  Observe: {
    configure: configureMock,
    dispatchEvents: dispatchEventsMock,
    reportError: reportErrorMock,
  },
}));

vi.mock("../../persistence/imperative", () => ({
  loadPreferences: async () => ({ crashReportsEnabled: true }),
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("__DEV__", false);
  configureMock.mockClear();
  dispatchEventsMock.mockClear();
  reportErrorMock.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("observe crash reporting availability", () => {
  it("disables crash reporting when extra.eas.projectId is omitted", async () => {
    state.expoConfig = {
      extra: {
        appVariant: "preview",
        relay: { url: "https://relay.example.com" },
        eas: { observe: { endpointUrl: "https://relay.example.com/v1/mobile/observe" } },
      },
    };
    const mod = await import("./observe");
    expect(mod.crashReportingAvailable).toBe(false);
    await mod.setCrashReportsEnabled(true);
    expect(dispatchEventsMock).not.toHaveBeenCalled();
    expect(configureMock).toHaveBeenCalledWith({
      dispatchingEnabled: false,
      environment: "preview",
    });
  });

  it("enables crash reporting only when both relay url and eas projectId are configured", async () => {
    state.expoConfig = {
      extra: {
        appVariant: "production",
        relay: { url: "https://relay.example.com" },
        eas: { projectId: "11111111-2222-3333-4444-555555555555" },
      },
    };
    const mod = await import("./observe");
    expect(mod.crashReportingAvailable).toBe(true);
    await mod.setCrashReportsEnabled(true);
    expect(dispatchEventsMock).toHaveBeenCalledTimes(1);
    expect(configureMock).toHaveBeenCalledWith({
      dispatchingEnabled: true,
      environment: "production",
    });
  });

  it("compiles patched expo-observe and its expo-app-metrics Gradle dep from source", () => {
    expect(mobilePackageJson.expo.autolinking.buildFromSource).toContain("expo-observe");
    expect(mobilePackageJson.expo.autolinking.buildFromSource).toContain("expo-app-metrics");
  });
});
