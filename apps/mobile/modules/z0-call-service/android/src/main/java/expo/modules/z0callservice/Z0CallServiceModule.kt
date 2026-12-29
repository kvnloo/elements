package expo.modules.z0callservice

import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** JS surface for the call foreground service and 120Hz call display lock. */
class Z0CallServiceModule : Module() {
  private val refreshRateLock = HighRefreshRateLock()

  override fun definition() = ModuleDefinition {
    Name("Z0CallService")
    Events("onAction")

    OnCreate {
      Z0CallService.listener = { action -> sendEvent("onAction", mapOf("action" to action)) }
    }
    OnDestroy {
      Z0CallService.listener = null
      appContext.currentActivity?.let { activity ->
        activity.runOnUiThread { refreshRateLock.restore(activity) }
      }
    }

    Function("start") { title: String, text: String, muted: Boolean ->
      appContext.reactContext?.let { Z0CallService.start(it, title, text, muted) }
    }
    Function("update") { title: String, text: String, muted: Boolean ->
      Z0CallService.update(title, text, muted)
    }
    Function("stop") {
      appContext.reactContext?.let { Z0CallService.stop(it) }
    }

    Function("syncFloatingOrbConfig") { orb: String, theme: String, sizeDp: Int, followAppTheme: Boolean ->
      appContext.reactContext?.let { ctx ->
        val intent = android.content.Intent("z0live.action.SET_ORB_CONFIG")
          .setPackage("app.zer0.z0live")
          .putExtra("orb", orb)
          .putExtra("theme", theme)
          .putExtra("size_dp", sizeDp)
          .putExtra("follow_app_theme", followAppTheme)
        ctx.sendBroadcast(intent)
      }
    }

    AsyncFunction("setHighRefreshRate") { enabled: Boolean ->
      val activity = appContext.currentActivity
      if (activity == null) {
        mapOf(
          "enabled" to false,
          "requestedHz" to 0.0,
          "activeHz" to 0.0,
          "maxHz" to 0.0,
          "modeId" to 0,
        )
      } else {
        refreshRateLock.apply(activity, enabled)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("getDisplayRefreshRate") { ->
      refreshRateLock.readState(appContext.currentActivity)
    }.runOnQueue(Queues.MAIN)
  }
}
