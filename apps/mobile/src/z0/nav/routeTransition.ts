/**
 * Android root-stack transitions, pure so tests pin them. The compact Thread window's own morph
 * (ThreadWindowMorphFrame) disables the native transition; otherwise Thread crossfades, and under
 * window glass every route crossfades so translucent screens never slide over each other.
 */
export type AndroidRouteAnimation = "fade" | "none";

/** Single source of truth shared by Stack.tsx and ThreadWindowMorphFrame. */
export function threadMorphDrives(input: {
  readonly android: boolean;
  readonly z0live: boolean;
  readonly usesSplitView: boolean;
}): boolean {
  return input.android && input.z0live && !input.usesSplitView;
}

export function androidRouteAnimation(input: {
  readonly routeName: string;
  readonly splitAnimation: AndroidRouteAnimation | undefined;
  readonly glass: boolean;
  readonly morphDrives: boolean;
}): AndroidRouteAnimation | undefined {
  const thread = input.routeName === "Thread";
  if (thread && input.morphDrives) return "none";
  if (input.splitAnimation !== undefined) return input.splitAnimation;
  if (input.glass || thread) return "fade";
  return undefined;
}
