package expo.modules.z0haptics

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** JS surface for [S25HapticEngine]. `play` takes a descriptor built by `z0Haptics.ts`. */
class Z0HapticsModule : Module() {
  private var engine: S25HapticEngine? = null

  private fun engine(): S25HapticEngine? {
    val context = appContext.reactContext ?: return null
    val host = appContext.currentActivity?.window?.decorView
    return engine ?: S25HapticEngine(context, host).also { engine = it }
  }

  override fun definition() = ModuleDefinition {
    Name("Z0Haptics")

    Function("play") { descriptorJson: String ->
      engine()?.playJson(descriptorJson, appContext.currentActivity?.window?.decorView)
    }

    Function("capabilities") { engine()?.capabilitiesJson() ?: "{}" }

    OnActivityEntersBackground { engine = null }
  }
}
