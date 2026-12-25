package expo.modules.z0systemsurfaces

import android.os.Trace
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** android.os.Trace slices from JS (EXPO_PUBLIC_Z0_JS_PROFILE=1 only); same thread as the caller. */
class Z0TraceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("Z0Trace")

    Function("beginSection") { name: String -> Trace.beginSection(name.take(127)) }

    Function("endSection") { Trace.endSection() }
  }
}
