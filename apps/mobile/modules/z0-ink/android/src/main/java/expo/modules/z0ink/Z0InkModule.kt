package expo.modules.z0ink

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class Z0InkModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("Z0Ink")
    View(Z0InkView::class) {
      Events("onStroke")
    }
  }
}
