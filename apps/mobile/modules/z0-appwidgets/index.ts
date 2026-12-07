import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ComponentType } from "react";
import { Platform, type ViewProps } from "react-native";

export interface WidgetProvider {
  readonly provider: string;
  readonly label: string;
}

export interface WindowState {
  /** Samsung DeX or another desktop-mode display. */
  readonly desktop: boolean;
  readonly multiWindow: boolean;
  /** The user allows this app to post bubbles. */
  readonly bubbles: boolean;
}

export type MiniAppSurface = "bubble" | "adjacent" | "freeform";
/** Window bounds in pixels: left, top, right, bottom. */
export type LaunchBounds = readonly [number, number, number, number];

interface Z0AppWidgetsNative {
  listProviders(): ReadonlyArray<WidgetProvider>;
  bind(provider: string): Promise<number | null>;
  unbind(widgetId: number): void;
  windowState(): WindowState;
  openMiniApp(title: string, bubble: boolean, bounds: LaunchBounds | null): MiniAppSurface;
}

const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<Z0AppWidgetsNative>("Z0AppWidgets")
    : null;

export const listWidgetProviders = (): ReadonlyArray<WidgetProvider> =>
  native?.listProviders() ?? [];

/** Shows the system's one-time bind prompt if needed. Null when the user declines. */
export const bindWidget = (provider: string): Promise<number | null> =>
  native ? native.bind(provider) : Promise.resolve(null);

export const unbindWidget = (widgetId: number): void => native?.unbind(widgetId);

export const windowState = (): WindowState =>
  native?.windowState() ?? { desktop: false, multiWindow: false, bubbles: false };

/** Null off Android. `bubble: false` always opens a window, never a bubble. */
export const openMiniApp = (
  title: string,
  options: { readonly bubble: boolean; readonly bounds?: LaunchBounds },
): MiniAppSurface | null =>
  native?.openMiniApp(title, options.bubble, options.bounds ?? null) ?? null;

export interface Z0AppWidgetViewProps extends ViewProps {
  readonly widgetId: number;
  /** Android system colour resource names (`system_accent1_500`) to `#rrggbb`. */
  readonly palette: Readonly<Record<string, string>>;
}

/** Null where the native module is missing (iOS, or an APK built before it was added). */
export const Z0AppWidgetView: ComponentType<Z0AppWidgetViewProps> | null = native
  ? requireNativeView<Z0AppWidgetViewProps>("Z0AppWidgets")
  : null;
