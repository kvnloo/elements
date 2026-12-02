package expo.modules.z0callservice

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** JS surface for the call foreground service. The service owns the notification; JS owns the call. */
class Z0CallServiceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("Z0CallService")
    Events("onAction")

    OnCreate {
      Z0CallService.listener = { action -> sendEvent("onAction", mapOf("action" to action)) }
    }
    OnDestroy { Z0CallService.listener = null }

    Function("start") { title: String, text: String, muted: Boolean ->
      val context = appContext.reactContext ?: return@Function
      Z0CallService.start(context, title, text, muted)
    }
    Function("update") { title: String, text: String, muted: Boolean ->
      Z0CallService.update(title, text, muted)
    }
    Function("stop") {
      val context = appContext.reactContext ?: return@Function
      Z0CallService.stop(context)
    }
  }
}
