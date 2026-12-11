package expo.modules.z0windowglass

import kotlin.math.abs

/**
 * Pure idle-free motion gate for [Z0LiquidGlassView] (J4/J6/A2). Kotlin twin of
 * `apps/mobile/src/z0/glass/Z0LiquidGlassViewMotion.ts` (unit-tested there); keep them equivalent.
 *
 * At rest nothing runs: no Choreographer vsync and no invalidate(). A tilt delta above the deadband
 * or a prop transition ([pulse]) wakes the loop for at most [SETTLE_MS], then it stops by itself.
 * Sub-deadband sensor noise never refreshes the settle timer.
 */
internal class Z0MotionGate {
  private var lastMotionMs = Long.MIN_VALUE / 2
  private var baseRx = Float.NaN
  private var baseRy = Float.NaN

  fun pulse(nowMs: Long) {
    lastMotionMs = nowMs
  }

  /** True only when the sample differs from the last ACCEPTED one by more than the deadband. */
  fun onSensorSample(rx: Float, ry: Float, nowMs: Long): Boolean {
    if (baseRx.isNaN()) {
      baseRx = rx
      baseRy = ry
      return false
    }
    if (abs(rx - baseRx) <= DEADBAND && abs(ry - baseRy) <= DEADBAND) return false
    baseRx = rx
    baseRy = ry
    lastMotionMs = nowMs
    return true
  }

  fun isMoving(nowMs: Long): Boolean = nowMs - lastMotionMs < SETTLE_MS

  fun reset() {
    lastMotionMs = Long.MIN_VALUE / 2
    baseRx = Float.NaN
    baseRy = Float.NaN
  }

  companion object {
    const val DEADBAND = 0.012f
    const val SETTLE_MS = 450L

    private fun live(attached: Boolean, windowVisible: Boolean, preset: String, kind: String) =
      attached && windowVisible && preset != "off" && kind != "preview"

    fun canAnimate(
      attached: Boolean,
      windowVisible: Boolean,
      preset: String,
      material: String,
      kind: String,
      reduceMotion: Boolean,
      thermalThrottled: Boolean,
    ): Boolean =
      live(attached, windowVisible, preset, kind) && !reduceMotion && !thermalThrottled &&
        (material == "water" || material == "quartz" || preset == "prism")

    fun wantsSensor(
      attached: Boolean,
      windowVisible: Boolean,
      preset: String,
      material: String,
      kind: String,
      reduceMotion: Boolean,
    ): Boolean =
      live(attached, windowVisible, preset, kind) && !reduceMotion &&
        (material == "quartz" || preset == "prism")
  }
}
