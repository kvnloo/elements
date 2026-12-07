package expo.modules.z0appwidgets

import android.os.Build
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

/**
 * Secondary surface for bubbles, adjacent windows and DeX/freeform. It mounts the "Z0MiniApp"
 * component on the application's existing ReactHost, so it shares stores with the main window and
 * never starts a second JS runtime.
 */
class Z0MiniAppActivity : ReactActivity() {
  override fun getMainComponentName() = "Z0MiniApp"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    // RN screens cannot restore from a saved state bundle.
    super.onCreate(null)
  }

  /**
   * Back is handled here, never in JS: the runtime is shared, so a JS back handler would pop the
   * main window's navigation instead of closing this one. A bubble collapses; a window closes.
   */
  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && isLaunchedFromBubble) {
      moveTaskToBack(true)
    } else {
      finishAndRemoveTask()
    }
  }
}
