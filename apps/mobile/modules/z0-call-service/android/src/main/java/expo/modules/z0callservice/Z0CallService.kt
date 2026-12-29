package expo.modules.z0callservice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Keeps a z0live call alive while the app is backgrounded or the screen is locked: a microphone
 * foreground service, an ongoing Hang up / Mute notification and a partial wakelock. It holds no
 * call logic. Notification taps are forwarded to JS, which hangs up or mutes and then calls stop().
 */
class Z0CallService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null
  private val handler = Handler(Looper.getMainLooper())
  private var muted = false
  private var title = "z0live call"
  private var text = ""

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    running = this
  }

  /** Refresh the notification in place. A running service needs no new start, so this is safe in the background. */
  private fun refresh(newTitle: String, newText: String, newMuted: Boolean) {
    title = newTitle
    text = newText
    muted = newMuted
    getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, buildNotification())
    wakeLock?.takeIf { it.isHeld }?.release()
    acquireWakeLock()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_HANGUP -> {
        // JS ends the call and calls stop(). If JS is gone there is nobody to do it, so do it here.
        val forwarded = listener?.also { it("hangup") } != null
        handler.postDelayed({ stopSelf() }, if (forwarded) HANGUP_GRACE_MS else 0L)
      }
      ACTION_MUTE -> {
        val forwarded = listener?.also { it(if (muted) "unmute" else "mute") } != null
        if (!forwarded) stopSelf()
      }
      else -> {
        intent?.let {
          title = it.getStringExtra(EXTRA_TITLE) ?: title
          text = it.getStringExtra(EXTRA_TEXT) ?: text
          muted = it.getBooleanExtra(EXTRA_MUTED, muted)
        }
        showNotification()
        acquireWakeLock()
      }
    }
    // A killed process has no call to resume; never restart a mic service without one.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    if (running === this) running = null
    handler.removeCallbacksAndMessages(null)
    wakeLock?.takeIf { it.isHeld }?.release()
    wakeLock = null
    super.onDestroy()
  }

  private fun showNotification() {
    ensureChannel()
    val notification = buildNotification()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun buildNotification(): Notification {
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val icon = resources.getIdentifier("notification_icon", "drawable", packageName)
      .takeIf { it != 0 } ?: applicationInfo.icon
    val builder = NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(icon)
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setContentIntent(open)
      .addAction(0, if (muted) "Unmute" else "Mute", action(ACTION_MUTE, 1))
      .addAction(0, "Hang up", action(ACTION_HANGUP, 2))
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
    return builder.build()
  }

  private fun action(name: String, code: Int): PendingIntent =
    PendingIntent.getService(
      this,
      code,
      Intent(this, Z0CallService::class.java).setAction(name),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, "z0live call", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Shown while a z0live call is running"
        setShowBadge(false)
      },
    )
  }

  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) return
    val power = getSystemService(Context.POWER_SERVICE) as PowerManager
    // Bounded so a leaked service cannot hold the CPU forever; each refresh renews it.
    wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "z0live:call").apply {
      setReferenceCounted(false)
      acquire(WAKELOCK_MS)
    }
  }

  companion object {
    private const val CHANNEL_ID = "z0live_call"
    private const val NOTIFICATION_ID = 7201
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_TEXT = "text"
    private const val EXTRA_MUTED = "muted"
    private const val ACTION_START = "expo.modules.z0callservice.START"
    private const val ACTION_HANGUP = "expo.modules.z0callservice.HANGUP"
    private const val ACTION_MUTE = "expo.modules.z0callservice.MUTE"
    private const val HANGUP_GRACE_MS = 5_000L
    private const val WAKELOCK_MS = 4 * 60 * 60 * 1000L

    /** Set by the Expo module while the JS runtime is alive. */
    @Volatile var listener: ((String) -> Unit)? = null
    @Volatile private var running: Z0CallService? = null
    private val main = Handler(Looper.getMainLooper())

    fun start(context: Context, title: String, text: String, muted: Boolean) {
      ContextCompat.startForegroundService(context, intent(context, title, text, muted))
    }

    fun update(title: String, text: String, muted: Boolean) {
      main.post { running?.refresh(title, text, muted) }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, Z0CallService::class.java))
    }

    private fun intent(context: Context, title: String, text: String, muted: Boolean) =
      Intent(context, Z0CallService::class.java)
        .setAction(ACTION_START)
        .putExtra(EXTRA_TITLE, title)
        .putExtra(EXTRA_TEXT, text)
        .putExtra(EXTRA_MUTED, muted)
  }
}
