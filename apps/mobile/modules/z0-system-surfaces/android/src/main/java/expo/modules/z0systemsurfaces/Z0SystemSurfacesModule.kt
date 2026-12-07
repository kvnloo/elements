package expo.modules.z0systemsurfaces

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.WindowInsets
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val AUTHENTICATORS = BIOMETRIC_WEAK or DEVICE_CREDENTIAL

/**
 * Resume lock primitive. `canAuthenticate` is false when the device has no enrolled biometric or
 * screen lock, so JS never locks the owner out of a device that cannot prompt. `authenticate`
 * resolves one of: "success", "cancelled", "failed", "unavailable".
 */
class Z0SystemSurfacesModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private var prompting = false

  override fun definition() = ModuleDefinition {
    Name("Z0SystemSurfaces")

    Function("canAuthenticate") {
      val context = appContext.reactContext ?: return@Function false
      BiometricManager.from(context).canAuthenticate(AUTHENTICATORS) ==
        BiometricManager.BIOMETRIC_SUCCESS
    }

    Function("readDisplayCutout") {
      val decor = appContext.currentActivity?.window?.peekDecorView() ?: return@Function null
      readCutout(decor)
    }

    AsyncFunction("authenticate") { title: String, promise: Promise ->
      main.post {
        val activity = appContext.currentActivity as? FragmentActivity
        if (activity == null || prompting) {
          promise.resolve(if (prompting) "cancelled" else "unavailable")
          return@post
        }
        prompting = true
        val callback = object : BiometricPrompt.AuthenticationCallback() {
          override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
            prompting = false
            promise.resolve("success")
          }

          override fun onAuthenticationError(code: Int, message: CharSequence) {
            prompting = false
            val cancelled = code == BiometricPrompt.ERROR_USER_CANCELED ||
              code == BiometricPrompt.ERROR_NEGATIVE_BUTTON ||
              code == BiometricPrompt.ERROR_CANCELED
            promise.resolve(if (cancelled) "cancelled" else "failed")
          }
        }
        val info = BiometricPrompt.PromptInfo.Builder()
          .setTitle(title)
          .setAllowedAuthenticators(AUTHENTICATORS)
          .build()
        BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback).authenticate(info)
      }
    }
  }

  private fun readCutout(view: View): Map<String, Any?>? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return CutoutProjection.unsupported()
    val insets = view.rootWindowInsets ?: return null
    val cutout = insets.displayCutout
    val rects =
      cutout?.boundingRects.orEmpty().map { intArrayOf(it.left, it.top, it.right, it.bottom) }
    val statusBarTopPx =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        insets.getInsetsIgnoringVisibility(WindowInsets.Type.statusBars()).top
      } else {
        @Suppress("DEPRECATION")
        insets.stableInsetTop
      }
    @Suppress("DEPRECATION")
    val rotation =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) view.display?.rotation ?: 0
      else appContext.currentActivity?.windowManager?.defaultDisplay?.rotation ?: 0
    return CutoutProjection.project(
      rects = rects,
      density = view.resources.displayMetrics.density,
      windowWidthPx = view.width,
      windowHeightPx = view.height,
      safeInsetTopPx = cutout?.safeInsetTop ?: 0,
      statusBarTopPx = statusBarTopPx,
      rotation = rotation,
    )
  }
}
