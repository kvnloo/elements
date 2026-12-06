package expo.modules.z0systemsurfaces

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * Quick Settings tile that opens the app on a deep link. It holds no state and no logic: the route
 * (`<scheme>://z0/call` or `<scheme>://new`) is resolved by the app's own linking config, and the
 * scheme comes from `z0_link_scheme`, which the config plugin writes per build variant.
 */
abstract class Z0TileService : TileService() {
  /** Deep-link authority + path after the scheme, e.g. `z0/call`. */
  protected abstract val target: String

  override fun onStartListening() {
    qsTile?.apply {
      state = Tile.STATE_INACTIVE
      updateTile()
    }
  }

  override fun onClick() {
    val id = resources.getIdentifier("z0_link_scheme", "string", packageName)
    if (id == 0) return
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("${getString(id)}://$target"))
      .setPackage(packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    if (Build.VERSION.SDK_INT >= 34) {
      val pending = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE)
      startActivityAndCollapse(pending)
    } else {
      @Suppress("DEPRECATION")
      startActivityAndCollapse(intent)
    }
  }
}

class Z0LiveVoiceTileService : Z0TileService() {
  override val target = "z0/call"
}

class Z0NewChatTileService : Z0TileService() {
  override val target = "new"
}
