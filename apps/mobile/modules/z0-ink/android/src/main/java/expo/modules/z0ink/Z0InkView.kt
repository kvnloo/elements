package expo.modules.z0ink

import android.content.Context
import android.graphics.Color
import android.view.MotionEvent
import androidx.ink.authoring.InProgressStrokeId
import androidx.ink.authoring.InProgressStrokesFinishedListener
import androidx.ink.authoring.InProgressStrokesView
import androidx.ink.brush.Brush
import androidx.ink.brush.StockBrushes
import androidx.ink.strokes.Stroke
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * Stylus-only ink layer. Pen and highlighter strokes render through androidx.ink and are reported
 * as raw points for the shared classifier. Finger touches fall through to the RN gesture handlers.
 */
class Z0InkView(context: Context, appContext: AppContext) :
  ExpoView(context, appContext), ReactPointerEventsView {
  // RN ignores JSX pointerEvents for ExpoView; NONE keeps this overlay out of RN JS touch targeting
  // so finger taps reach Pressables beneath it. Native dispatch still delivers stylus events here.
  override val pointerEvents: PointerEvents = PointerEvents.NONE

  private val onStroke by EventDispatcher()
  private val strokesView = InProgressStrokesView(context)
  private val points = ArrayList<Map<String, Double>>()
  private var active: InProgressStrokeId? = null
  private var highlighter = false

  private val penBrush =
    Brush.createWithColorIntArgb(StockBrushes.pressurePen(), Color.argb(255, 120, 200, 255), 4f, 0.1f)
  private val highlighterBrush =
    Brush.createWithColorIntArgb(StockBrushes.highlighter(), Color.argb(110, 255, 230, 80), 22f, 0.1f)

  init {
    addView(strokesView)
    strokesView.addFinishedStrokesListener(
      object : InProgressStrokesFinishedListener {
        override fun onStrokesFinished(strokes: Map<InProgressStrokeId, Stroke>) {
          // Ink is a transient gesture surface; fade it out after the hand-off.
          val ids = strokes.keys.toSet()
          postDelayed({ strokesView.removeFinishedStrokes(ids) }, 900)
        }
      },
    )
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    strokesView.layout(0, 0, r - l, b - t)
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean =
    event.getToolType(event.actionIndex) == MotionEvent.TOOL_TYPE_STYLUS || active != null

  override fun onTouchEvent(event: MotionEvent): Boolean {
    val i = event.actionIndex
    if (event.getToolType(i) != MotionEvent.TOOL_TYPE_STYLUS && active == null) return false
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        highlighter = (event.buttonState and MotionEvent.BUTTON_STYLUS_PRIMARY) != 0
        points.clear()
        active = strokesView.startStroke(event, event.getPointerId(i), if (highlighter) highlighterBrush else penBrush)
        parent?.requestDisallowInterceptTouchEvent(true)
        record(event)
      }
      MotionEvent.ACTION_MOVE -> {
        val id = active ?: return false
        for (p in 0 until event.pointerCount) {
          if (event.getToolType(p) == MotionEvent.TOOL_TYPE_STYLUS) {
            strokesView.addToStroke(event, event.getPointerId(p), id)
          }
        }
        record(event)
      }
      MotionEvent.ACTION_UP -> {
        val id = active ?: return false
        strokesView.finishStroke(event, event.getPointerId(i), id)
        record(event)
        active = null
        val density = resources.displayMetrics.density.toDouble()
        onStroke(
          mapOf(
            "brush" to (if (highlighter) "highlighter" else "pen"),
            "points" to points.map { mapOf("x" to it["x"]!! / density, "y" to it["y"]!! / density) },
          ),
        )
      }
      MotionEvent.ACTION_CANCEL -> {
        active?.let { strokesView.cancelStroke(it, event) }
        active = null
      }
    }
    return true
  }

  private fun record(event: MotionEvent) {
    // Raw pixels here; divided by density on emit so JS sees the same dp space as layout rects.
    // getRawX/Y are screen-space; the view's own offset is subtracted to match RN window coords.
    val loc = IntArray(2)
    getLocationInWindow(loc)
    points.add(mapOf("x" to (event.x + loc[0]).toDouble(), "y" to (event.y + loc[1]).toDouble()))
  }
}
