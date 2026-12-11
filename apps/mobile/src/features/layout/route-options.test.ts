import * as NodeModule from "node:module";
import { expect, it, vi } from "vite-plus/test";

const requireFromNative = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
);
const { getStateFromPath } = requireFromNative("@react-navigation/core") as {
  readonly getStateFromPath: typeof import("@react-navigation/native").getStateFromPath;
};

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("../../native/glass-header-options", () => ({ GLASS_HEADER_OPTIONS: {} }));
vi.mock("../../native/sheet-surface", () => ({ formSheetDetents: () => [0.55] }));

import { sheetRoute } from "./route-options";

it("resolves connections/new to ConnectionsNew on a cold link", () => {
  const state = getStateFromPath("connections/new", {
    initialRouteName: "Home",
    screens: { Home: "", ConnectionsNew: "connections/new" },
  });
  expect(state?.routes.map((route) => route.name)).toEqual(["Home", "ConnectionsNew"]);
});

it("presents ConnectionsNew as a card on Android like Connections, not an empty formSheet scrim", () => {
  const options = sheetRoute({ detent: 0.55, maxDetent: 0.7, android: "card" });
  expect(options.presentation).toBe("card");
});
