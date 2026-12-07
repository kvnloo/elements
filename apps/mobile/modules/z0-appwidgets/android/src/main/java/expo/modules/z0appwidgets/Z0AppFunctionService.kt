package expo.modules.z0appwidgets

import android.app.appfunctions.AppFunctionException
import android.app.appfunctions.AppFunctionService
import android.app.appfunctions.ExecuteAppFunctionRequest
import android.app.appfunctions.ExecuteAppFunctionResponse
import android.app.appsearch.GenericDocument
import android.content.Intent
import android.content.pm.SigningInfo
import android.net.Uri
import android.os.CancellationSignal
import android.os.OutcomeReceiver
import androidx.annotation.RequiresApi

/**
 * Android 16 AppFunctions. The manifest restricts binding to the system
 * (BIND_APP_FUNCTION_SERVICE) and the system only forwards callers that hold
 * EXECUTE_APP_FUNCTIONS. Functions open app screens or report status; none returns thread
 * content, tokens or pairing data.
 */
@RequiresApi(36)
class Z0AppFunctionService : AppFunctionService() {
  override fun onExecuteFunction(
    request: ExecuteAppFunctionRequest,
    callingPackage: String,
    callingPackageSigningInfo: SigningInfo,
    cancellationSignal: CancellationSignal,
    callback: OutcomeReceiver<ExecuteAppFunctionResponse, AppFunctionException>,
  ) {
    val path = when (request.functionIdentifier) {
      "z0.getStatus" -> null
      "z0.newChat" -> "new"
      "z0.startVoice" -> "z0/call"
      else -> return callback.onError(
        AppFunctionException(AppFunctionException.ERROR_FUNCTION_NOT_FOUND, "Unknown function"),
      )
    }
    if (path != null) {
      val scheme = getString(resources.getIdentifier("z0_link_scheme", "string", packageName))
      startActivity(
        Intent(Intent.ACTION_VIEW, Uri.parse("$scheme://$path"))
          .setPackage(packageName)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      )
    }
    val result = GenericDocument.Builder<GenericDocument.Builder<*>>("", "", "")
      .setPropertyString("app", packageName)
      .setPropertyBoolean("opened", path != null)
      .build()
    callback.onResult(ExecuteAppFunctionResponse(result))
  }
}
