import {
  beginReachPull,
  endReachPull,
  resolveReachScroll,
  updateReachPull,
  type ReachPullSession,
  type ReachStage,
} from "@t3tools/z0-gestures/reachability-header";
import { createContext, use, useEffect, useRef, useState } from "react";
import {
  useNativeGesture,
  usePanGesture,
  useSimultaneousGestures,
  type NativeGesture,
} from "react-native-gesture-handler";
import {
  ReduceMotion,
  runOnJS,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../lib/appState";
import { z0Haptics } from "../gestures/z0Haptics";

/** The spring the One UI header settled on; kept so the reach motion feels the same. */
export const REACH_SETTLE_SPRING = { stiffness: 150, damping: 19.6, mass: 1 } as const;

export interface ReachabilityCore {
  readonly stage: ReachStage;
  /** True while the reach slot holds its height: from the first expand until the collapse settles. */
  readonly open: boolean;
  readonly refreshing: boolean;
  /** 0 compact .. 1 expanded; follows the finger, then springs to the settled stage. */
  readonly progress: SharedValue<number>;
  /** 0..1 toward the refresh threshold while an expanded header is pulled. */
  readonly refreshProgress: SharedValue<number>;
  readonly reduceMotion: boolean;
  readonly settle: (stage: ReachStage) => void;
  readonly runRefresh: (refresh: () => Promise<unknown> | void) => void;
}

export function useReachabilityCoreState(): ReachabilityCore {
  const reduceMotion = useReduceMotionEnabled();
  const [stage, setStage] = useState<ReachStage>("compact");
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const progress = useSharedValue(0);
  const refreshProgress = useSharedValue(0);

  const settle = (next: ReachStage) => {
    setStage(next);
    if (next === "expanded") setOpen(true);
    const target = next === "expanded" ? 1 : 0;
    // The slot keeps its static height until the collapse finishes, so only transform and
    // opacity animate; the slot itself changes size once, never per frame.
    const onSettled = (finished?: boolean) => {
      "worklet";
      if (finished && target === 0) runOnJS(setOpen)(false);
    };
    progress.set(
      reduceMotion
        ? withTiming(target, { duration: 120, reduceMotion: ReduceMotion.System }, onSettled)
        : withSpring(
            target,
            { ...REACH_SETTLE_SPRING, reduceMotion: ReduceMotion.System },
            onSettled,
          ),
    );
    refreshProgress.set(withTiming(0, { duration: 120, reduceMotion: ReduceMotion.System }));
  };

  const runRefresh = (refresh: () => Promise<unknown> | void) => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    void Promise.resolve()
      .then(refresh)
      .catch(() => undefined)
      .finally(() => {
        refreshingRef.current = false;
        setRefreshing(false);
        z0Haptics.confirm(reduceMotion);
      });
  };

  return {
    stage,
    open,
    refreshing,
    progress,
    refreshProgress,
    reduceMotion,
    settle,
    runRefresh,
  };
}

/**
 * One reach header for the Z0 shell. The shell owns it so the app bar above Pull requests and
 * Usage and the list below read the same stage; Home, which draws its own header, makes its own.
 */
export const ReachabilityPullContext = createContext<ReachabilityCore | null>(null);

export function useReachabilityContext() {
  return use(ReachabilityPullContext);
}

/** Collapses the shared header when the shell switches tabs. */
export function useCollapseOnChange(core: ReachabilityCore, key: string) {
  const previous = useRef(key);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a tab switch resets the shared reach header
  useEffect(() => {
    if (previous.current === key) return;
    previous.current = key;
    if (core.stage !== "compact") core.settle("compact");
  }, [core, key]);
}

interface PanFrame {
  readonly translationY: number;
}

interface PanEnd extends PanFrame {
  readonly velocityY: number;
  readonly canceled?: boolean;
}

/**
 * Drives a reach core from a list: a pan that runs with the list's own scroll gesture, guarded by
 * the scroll offset, so it works on Android (offset stays 0 under the pull) and iOS (it goes negative).
 * `onScroll` takes the content offset measured from the top of the content.
 */
const REACH_COMPACT_ACTIVE_OFFSET_Y: [number, number] = [-Number.MAX_SAFE_INTEGER, 8];
const REACH_EXPANDED_ACTIVE_OFFSET_Y: [number, number] = [-8, 8];

export function useReachabilityPull(options: {
  readonly enabled: boolean;
  readonly onRefresh?: () => Promise<unknown> | void;
  readonly scrollGesture?: NativeGesture;
  /** Header to drive when there is no shell context (Home). */
  readonly core?: ReachabilityCore;
}) {
  const context = useReachabilityContext();
  const core = options.core ?? context;
  const ownScroll = useNativeGesture();
  const scrollGesture = options.scrollGesture ?? ownScroll;
  const active = options.enabled && core !== null;
  const scrollYRef = useRef(0);
  const sessionRef = useRef<ReachPullSession | null>(null);

  const begin = () => {
    if (!active || !core) return;
    sessionRef.current = beginReachPull({ scrollY: scrollYRef.current, stage: core.stage });
  };
  const update = (event: PanFrame) => {
    const session = sessionRef.current;
    if (!active || !core || !session) return;
    const frame = updateReachPull(session, { dy: event.translationY, scrollY: scrollYRef.current });
    sessionRef.current = frame.session;
    if (!frame.session.armed) return;
    core.progress.set(frame.progress);
    core.refreshProgress.set(frame.refreshProgress);
    if (frame.crossedRefresh) z0Haptics.tick(core.reduceMotion);
  };
  const end = (event: PanEnd) => {
    const session = sessionRef.current;
    sessionRef.current = null;
    if (!active || !core || !session) return;
    if (!session.armed) return;
    const result = event.canceled
      ? { stage: session.startStage, refresh: false, changed: false }
      : endReachPull(session, { dy: event.translationY, velocityY: event.velocityY });
    if (result.changed) z0Haptics.detent(core.reduceMotion);
    core.settle(result.stage);
    if (result.refresh && options.onRefresh) core.runRefresh(options.onRefresh);
  };

  const pan = usePanGesture({
    enabled: active,
    // Compact only opens on a downward pull. Claiming upward drags too woke this JS-thread pan on
    // every list scroll (159 reach.begin/update calls in the first 250 ms) for no possible effect.
    activeOffsetY:
      core?.stage === "expanded" ? REACH_EXPANDED_ACTIVE_OFFSET_Y : REACH_COMPACT_ACTIVE_OFFSET_Y,
    failOffsetX: [-24, 24],
    runOnJS: true,
    simultaneousWith: scrollGesture,
    onActivate: begin,
    onUpdate: update,
    onDeactivate: end,
    onFinalize: () => {
      sessionRef.current = null;
    },
  });
  const gesture = useSimultaneousGestures(scrollGesture, pan);

  return {
    core,
    gesture,
    /** The header owns refresh here, so the list's RefreshControl stays off. */
    handlesRefresh: active && Boolean(options.onRefresh),
    onScroll: (offsetY: number) => {
      scrollYRef.current = offsetY;
      if (!active || !core || sessionRef.current) return;
      const next = resolveReachScroll({ offsetY, stage: core.stage });
      if (next !== core.stage) core.settle(next);
    },
  };
}
