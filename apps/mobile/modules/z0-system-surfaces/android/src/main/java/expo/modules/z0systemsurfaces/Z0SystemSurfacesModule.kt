package expo.modules.z0systemsurfaces

import android.os.Handler
import android.os.Looper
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
}
