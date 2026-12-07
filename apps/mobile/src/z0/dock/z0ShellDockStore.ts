import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { createStore } from "../store";

export type UsageDockView = "cost" | "tokens" | "limits";
export type UsageDockWindow = "24h" | "7d" | "30d" | "90d";

export interface HomeDockFilterState {
  readonly hasConnections: boolean;
  readonly customized: boolean;
  readonly items: ReadonlyArray<AppBarMenuItem>;
  readonly onOpenEnvironments?: () => void;
}

export interface UsageDockControlsState {
  readonly active: boolean;
  readonly view: UsageDockView;
  readonly window: UsageDockWindow;
  readonly onSelectView: ((next: UsageDockView) => void) | null;
  readonly onSelectWindow: ((next: UsageDockWindow) => void) | null;
}

export interface Z0ShellDockState {
  readonly homeFilter: HomeDockFilterState;
  readonly usage: UsageDockControlsState;
}

const INITIAL_STATE: Z0ShellDockState = {
  homeFilter: {
    hasConnections: false,
    customized: false,
    items: [],
  },
  usage: {
    active: false,
    view: "cost",
    window: "30d",
    onSelectView: null,
    onSelectWindow: null,
  },
};

export const z0ShellDockStore = createStore<Z0ShellDockState>(INITIAL_STATE);

export function setHomeDockFilter(next: HomeDockFilterState): void {
  z0ShellDockStore.set((prev) => ({
    ...prev,
    homeFilter: next,
  }));
}

export function setUsageDockControls(next: UsageDockControlsState): void {
  z0ShellDockStore.set((prev) => ({
    ...prev,
    usage: next,
  }));
}
