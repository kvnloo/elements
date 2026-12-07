package expo.modules.z0appwidgets

import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import expo.modules.ReactActivityDelegateWrapper

/**
 * Secondary surface for bubbles, adjacent windows and DeX/freeform. It mounts the "Z0MiniApp"
 * component on the application's existing ReactHost, so it shares stores with the main window and
 * never starts a second JS runtime.
 */
class Z0MiniAppActivity : ReactActivity() {
  override fun getMainComponentName() = "Z0MiniApp"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    ReactActivityDelegateWrapper(this, true, DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled))

  override fun onCreate(savedInstanceState: Bundle?) {
    // RN screens cannot restore from a saved state bundle.
    super.onCreate(null)
  }
}
