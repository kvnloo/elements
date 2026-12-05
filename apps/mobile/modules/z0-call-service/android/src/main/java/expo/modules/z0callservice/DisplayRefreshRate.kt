package expo.modules.z0callservice

import android.app.Activity
import android.os.Build
import android.view.Display
import android.view.View

data class DisplayModeSpec(
  val modeId: Int,
  val physicalWidth: Int,
  val physicalHeight: Int,
  val refreshRate: Float,
)

/**
 * Selects the highest refresh-rate display mode matching the active physical resolution.
 * Ties break toward the lowest modeId to remain deterministic across device reboots.
 */
fun selectHighestRefreshRateMode(
  modes: List<DisplayModeSpec>,
  activeWidth: Int,
  activeHeight: Int,
): DisplayModeSpec? {
  return modes
    .filter { it.physicalWidth == activeWidth && it.physicalHeight == activeHeight }
    .sortedWith(compareByDescending<DisplayModeSpec> { it.refreshRate }.thenBy { it.modeId })
    .firstOrNull()
}

/**
 * Locks the Activity window (and Android 15+ View frame rate vote) to the display's peak
 * refresh rate (e.g. 120 Hz on Samsung Galaxy S25) while hands-free voice animations run,
 * and restores the window's prior settings cleanly when leaving or backgrounding.
 *
 * Uses an explicit numeric refresh rate rather than `REQUESTED_FRAME_RATE_CATEGORY_HIGH`
 * because Samsung One UI maps the high category to 90 Hz on 120 Hz LTPO panels.
 */
class HighRefreshRateLock {
  private data class SavedWindowRate(
    val preferredDisplayModeId: Int,
    val preferredRefreshRate: Float,
    val requestedFrameRate: Float?,
  )

  private var saved: SavedWindowRate? = null

  private fun resolveDisplay(activity: Activity): Display? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      activity.display
    } else {
      @Suppress("DEPRECATION")
      activity.windowManager.defaultDisplay
    }

  fun apply(activity: Activity, enabled: Boolean): Map<String, Any> {
    val window = activity.window
    val display = resolveDisplay(activity)
      ?: return mapOf(
        "enabled" to false,
        "requestedHz" to 0.0,
        "activeHz" to 0.0,
        "maxHz" to 0.0,
        "modeId" to 0,
      )

    val activeMode = display.mode
    val specs = display.supportedModes.map {
      DisplayModeSpec(it.modeId, it.physicalWidth, it.physicalHeight, it.refreshRate)
    }
    val best = selectHighestRefreshRateMode(specs, activeMode.physicalWidth, activeMode.physicalHeight)

    if (enabled) {
      if (saved == null) {
        val prevFrameRate = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
          window.decorView.requestedFrameRate
        } else {
          null
        }
        saved = SavedWindowRate(
          preferredDisplayModeId = window.attributes.preferredDisplayModeId,
          preferredRefreshRate = window.attributes.preferredRefreshRate,
          requestedFrameRate = prevFrameRate,
        )
      }
      if (best != null) {
        window.attributes = window.attributes.apply {
          preferredDisplayModeId = best.modeId
          preferredRefreshRate = best.refreshRate
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
          window.decorView.requestedFrameRate = best.refreshRate
        }
      }
      val requestedHz = (best?.refreshRate ?: activeMode.refreshRate).toDouble()
      return mapOf(
        "enabled" to true,
        "requestedHz" to requestedHz,
        "activeHz" to display.mode.refreshRate.toDouble(),
        "maxHz" to requestedHz,
        "modeId" to (best?.modeId ?: activeMode.modeId),
      )
    }

    restore(activity)
    val maxHz = (best?.refreshRate ?: activeMode.refreshRate).toDouble()
    return mapOf(
      "enabled" to false,
      "requestedHz" to 0.0,
      "activeHz" to display.mode.refreshRate.toDouble(),
      "maxHz" to maxHz,
      "modeId" to display.mode.modeId,
    )
  }

  fun restore(activity: Activity) {
    val prev = saved ?: return
    val window = activity.window
    window.attributes = window.attributes.apply {
      preferredDisplayModeId = prev.preferredDisplayModeId
      preferredRefreshRate = prev.preferredRefreshRate
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
      window.decorView.requestedFrameRate =
        prev.requestedFrameRate ?: View.REQUESTED_FRAME_RATE_CATEGORY_DEFAULT
    }
    saved = null
  }

  fun readState(activity: Activity?): Map<String, Any> {
    val display = activity?.let { resolveDisplay(it) }
      ?: return mapOf(
        "activeHz" to 0.0,
        "maxHz" to 0.0,
        "preferredHz" to 0.0,
        "modeId" to 0,
        "supportedHz" to emptyList<Double>(),
      )
    val activeMode = display.mode
    val specs = display.supportedModes.map {
      DisplayModeSpec(it.modeId, it.physicalWidth, it.physicalHeight, it.refreshRate)
    }
    val best = selectHighestRefreshRateMode(specs, activeMode.physicalWidth, activeMode.physicalHeight)
    val supportedHz = specs
      .filter { it.physicalWidth == activeMode.physicalWidth && it.physicalHeight == activeMode.physicalHeight }
      .map { it.refreshRate.toDouble() }
      .distinct()
      .sortedDescending()
    return mapOf(
      "activeHz" to activeMode.refreshRate.toDouble(),
      "maxHz" to (best?.refreshRate ?: activeMode.refreshRate).toDouble(),
      "preferredHz" to activity.window.attributes.preferredRefreshRate.toDouble(),
      "modeId" to activeMode.modeId,
      "supportedHz" to supportedHz,
    )
  }
}
