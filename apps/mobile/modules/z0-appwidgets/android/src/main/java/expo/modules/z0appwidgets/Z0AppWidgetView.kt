package expo.modules.z0appwidgets

import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetHostView
import android.appwidget.AppWidgetManager
import android.content.Context
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.util.SparseIntArray
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/** One host for the app. The id only has to be stable; it namespaces this app's widget ids. */
internal object Z0WidgetHost {
  private var host: AppWidgetHost? = null

  fun get(context: Context): AppWidgetHost =
    host ?: AppWidgetHost(context.applicationContext, 0x7a30).also {
      host = it
      it.startListening()
    }
}

/**
 * Shows one bound widget in the system's own AppWidgetHostView. The provider's RemoteViews are
 * inflated by the framework; this view never reads or walks them. Re-tinting goes through
 * setColorResources (API 31+), which only remaps the system colour resources the widget asks for.
 */
class Z0AppWidgetView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private var hostView: AppWidgetHostView? = null
  private var palette: Map<String, String> = emptyMap()

  fun setWidgetId(id: Int) {
    hostView?.let { removeView(it) }
    hostView = null
    val info = AppWidgetManager.getInstance(context).getAppWidgetInfo(id) ?: return
    // The application context on purpose: the activity's LayoutInflater carries AppCompat's view
    // factory, which reads this app's theme attributes and fails on the provider's layouts.
    hostView = Z0WidgetHost.get(context).createView(context.applicationContext, id, info).also {
      it.setPadding(0, 0, 0, 0)
      addView(it)
    }
    applyPalette()
    requestLayout()
  }

  /** `system_accent1_500` style resource names to `#rrggbb`. Empty restores the device colours. */
  fun setPalette(next: Map<String, String>) {
    palette = next
    applyPalette()
  }

  private fun applyPalette() {
    val view = hostView ?: return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    if (palette.isEmpty()) return view.resetColorResources()
    val colors = SparseIntArray()
    for ((name, hex) in palette) {
      val id = resources.getIdentifier(name, "color", "android")
      if (id != 0) runCatching { colors.put(id, Color.parseColor(hex)) }
    }
    view.setColorResources(colors)
  }

  // RN lays out only views it created, so the host view is sized here.
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    val view = hostView ?: return
    val width = right - left
    val height = bottom - top
    view.measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
    )
    view.layout(0, 0, width, height)
    if (changed && width > 0 && height > 0) {
      val density = resources.displayMetrics.density
      val w = (width / density).toInt()
      val h = (height / density).toInt()
      @Suppress("DEPRECATION")
      view.updateAppWidgetSize(Bundle(), w, h, w, h)
    }
  }

  override fun requestLayout() {
    super.requestLayout()
    // A widget update asks for layout, but RN never runs a pass for native-only children.
    // measure() + layout() rather than onLayout(): together they run onLayout and clear this
    // view's layout-requested flag. While that flag is set, the host view's next request stops
    // before it reaches here, and a re-tinted widget would stay unlaid-out (blank).
    post {
      if (!isAttachedToWindow) return@post
      measure(
        MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
      )
      layout(left, top, right, bottom)
    }
  }
}
