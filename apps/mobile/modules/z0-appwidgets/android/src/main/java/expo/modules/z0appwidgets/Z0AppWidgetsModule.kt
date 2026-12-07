package expo.modules.z0appwidgets

import android.app.Activity
import android.app.ActivityOptions
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Rect
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val BIND_REQUEST = 0x7a31
private const val CHANNEL = "z0-mini-app"
private const val SHORTCUT = "z0-mini-app"
private const val NOTIFICATION = 0x7a32

class Z0AppWidgetsModule : Module() {
  private var pendingBind: Pair<Int, Promise>? = null

  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React context unavailable" }

  override fun definition() = ModuleDefinition {
    Name("Z0AppWidgets")

    Function("listProviders") {
      val pm = context.packageManager
      AppWidgetManager.getInstance(context).installedProviders.map {
        mapOf("provider" to it.provider.flattenToString(), "label" to it.loadLabel(pm))
      }
    }

    // Resolves the widget id, or null when the user declines the system bind prompt.
    AsyncFunction("bind") { provider: String, promise: Promise ->
      val component = requireNotNull(ComponentName.unflattenFromString(provider)) { "Bad provider" }
      val id = Z0WidgetHost.get(context).allocateAppWidgetId()
      if (AppWidgetManager.getInstance(context).bindAppWidgetIdIfAllowed(id, component)) {
        promise.resolve(id)
        return@AsyncFunction
      }
      val activity = requireNotNull(appContext.currentActivity) { "No activity" }
      pendingBind?.let { (stale, waiting) ->
        Z0WidgetHost.get(context).deleteAppWidgetId(stale)
        waiting.resolve(null)
      }
      pendingBind = id to promise
      activity.startActivityForResult(
        Intent(AppWidgetManager.ACTION_APPWIDGET_BIND)
          .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
          .putExtra(AppWidgetManager.EXTRA_APPWIDGET_PROVIDER, component),
        BIND_REQUEST,
      )
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != BIND_REQUEST) return@OnActivityResult
      val (id, promise) = pendingBind ?: return@OnActivityResult
      pendingBind = null
      if (payload.resultCode == Activity.RESULT_OK) {
        promise.resolve(id)
      } else {
        Z0WidgetHost.get(context).deleteAppWidgetId(id)
        promise.resolve(null)
      }
    }

    Function("unbind") { id: Int -> Z0WidgetHost.get(context).deleteAppWidgetId(id) }

    Function("windowState") {
      val activity = appContext.currentActivity
      val config = (activity ?: context).resources.configuration
      val desk = config.uiMode and Configuration.UI_MODE_TYPE_MASK == Configuration.UI_MODE_TYPE_DESK
      // Samsung adds this field to Configuration; it is absent on other devices and may go away.
      val dex = runCatching {
        config.javaClass.getField("semDesktopModeEnabled").getInt(config) == 1
      }.getOrDefault(false)
      mapOf(
        "desktop" to (desk || dex),
        "multiWindow" to (activity?.isInMultiWindowMode ?: false),
        "bubbles" to bubblesAllowed(),
      )
    }

    /**
     * Opens the mini app and returns the surface used. `bounds` ([left, top, right, bottom] px)
     * asks for a freeform window. Without bounds a bubble is posted when `bubble` is set and the
     * user allows bubbles; otherwise the mini app opens in an adjacent window.
     */
    Function("openMiniApp") { title: String, bubble: Boolean, bounds: List<Int>? ->
      val activity = requireNotNull(appContext.currentActivity) { "No activity" }
      val intent = Intent(activity, Z0MiniAppActivity::class.java)
      if (bounds == null && bubble && bubblesAllowed()) {
        postBubble(title, intent)
        return@Function "bubble"
      }
      intent.addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_MULTIPLE_TASK or
          Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT,
      )
      val options = ActivityOptions.makeBasic()
      // Stay on the display the app is on (DeX monitor, external display), never jump to another.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        activity.display?.let { options.launchDisplayId = it.displayId }
      }
      if (bounds != null && bounds.size == 4) {
        options.launchBounds = Rect(bounds[0], bounds[1], bounds[2], bounds[3])
      }
      activity.startActivity(intent, options.toBundle())
      if (bounds != null) "freeform" else "adjacent"
    }

    View(Z0AppWidgetView::class) {
      Prop("widgetId") { view: Z0AppWidgetView, id: Int -> view.setWidgetId(id) }
      Prop("palette") { view: Z0AppWidgetView, palette: Map<String, String> -> view.setPalette(palette) }
    }
  }

  private fun bubblesAllowed(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
    val manager = context.getSystemService(NotificationManager::class.java)
    return manager.bubblePreference != NotificationManager.BUBBLE_PREFERENCE_NONE
  }

  private fun postBubble(title: String, intent: Intent) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val icon = IconCompat.createWithResource(context, context.applicationInfo.icon)
    val person = Person.Builder().setName(title).setIcon(icon).setImportant(true).build()
    // Bubbles need a long-lived conversation shortcut and a channel that allows them.
    ShortcutManagerCompat.pushDynamicShortcut(
      context,
      ShortcutInfoCompat.Builder(context, SHORTCUT)
        .setLongLived(true)
        .setShortLabel(title)
        .setIcon(icon)
        .setPerson(person)
        .setIntent(Intent(context, Z0MiniAppActivity::class.java).setAction(Intent.ACTION_VIEW))
        .build(),
    )
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL, "Mini apps", NotificationManager.IMPORTANCE_HIGH).apply {
        setAllowBubbles(true)
      },
    )
    // The system fills in the bubble's display and task, so the PendingIntent has to be mutable.
    // It names this app's non-exported activity explicitly, so it cannot be redirected.
    val pending = PendingIntent.getActivity(
      context,
      NOTIFICATION,
      intent.setAction(Intent.ACTION_VIEW),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
    )
    val bubble = NotificationCompat.BubbleMetadata.Builder(pending, icon)
      .setDesiredHeight(600)
      .setSuppressNotification(true)
      .build()
    @Suppress("MissingPermission") // bubblesAllowed() already checked areNotificationsEnabled().
    NotificationManagerCompat.from(context).notify(
      NOTIFICATION,
      NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(icon)
        .setContentTitle(title)
        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        .setShortcutId(SHORTCUT)
        .setStyle(NotificationCompat.MessagingStyle(person).addMessage(title, System.currentTimeMillis(), person))
        .setBubbleMetadata(bubble)
        .build(),
    )
  }
}
