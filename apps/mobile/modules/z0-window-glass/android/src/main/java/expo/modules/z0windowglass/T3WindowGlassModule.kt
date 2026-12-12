package expo.modules.z0windowglass

import android.app.Activity
import android.app.ActivityOptions
import android.app.WallpaperManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Display
import android.view.View
import android.view.WindowManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.lang.reflect.Constructor
import java.lang.reflect.Method
import java.util.WeakHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean

private const val DESKTOP_COLORS_PREFS = "t3_desktop_colors"
private const val DESKTOP_COLORS_KEY = "colors"

/**
 * Samsung One UI omits `ro.surface_flinger.supports_background_blur` (leaving AOSP
 * `isCrossWindowBlurEnabled` false) while exposing public `android.view.SemBlurInfo` +
 * `View.semSetBlurInfo` (SDK/TEST-API) backed by SurfaceFlinger `BackgroundBlurDrawable`.
 */
private object SamsungWindowBlur {
  private const val BLUR_MODE_WINDOW = 0
  private const val MAX_SEM_BLUR_PX = 400

  private data class ReflectionHandles(
    val builderCtor: Constructor<*>,
    val setRadius: Method,
    val setBackgroundColor: Method,
    val build: Method,
    val semSetBlurInfo: Method,
  )

  private val pendingAttachListeners = WeakHashMap<View, View.OnAttachStateChangeListener>()
  private val pendingRadiusPx = WeakHashMap<View, Int>()

  private val handles: ReflectionHandles? by lazy {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
      !Build.MANUFACTURER.equals("samsung", ignoreCase = true)
    ) {
      return@lazy null
    }
    runCatching {
      val blurInfoClass = Class.forName("android.view.SemBlurInfo")
      val builderClass = Class.forName("android.view.SemBlurInfo\$Builder")
      ReflectionHandles(
        builderCtor = builderClass.getConstructor(Int::class.javaPrimitiveType),
        setRadius = builderClass.getMethod("setRadius", Int::class.javaPrimitiveType),
        setBackgroundColor = builderClass.getMethod("setBackgroundColor", Int::class.javaPrimitiveType),
        build = builderClass.getMethod("build"),
        semSetBlurInfo = View::class.java.getMethod("semSetBlurInfo", blurInfoClass),
      )
    }.getOrNull()
  }

  fun isAvailable(): Boolean = handles != null

  fun isSupported(context: Context): Boolean {
    if (!isAvailable()) return false
    val reduceTransparency = runCatching {
      Settings.System.getInt(context.contentResolver, "accessibility_reduce_transparency", 0)
    }.getOrDefault(0)
    return reduceTransparency == 0
  }

  fun apply(decorView: View, radiusPx: Int): Boolean {
    val api = handles ?: return false
    pendingRadiusPx[decorView] = radiusPx
    if (decorView.isAttachedToWindow) {
      pendingAttachListeners.remove(decorView)?.let { decorView.removeOnAttachStateChangeListener(it) }
      return applyNow(api, decorView, radiusPx)
    }
    if (!pendingAttachListeners.containsKey(decorView)) {
      val listener = object : View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(view: View) {
          view.removeOnAttachStateChangeListener(this)
          pendingAttachListeners.remove(view)
          val latestPx = pendingRadiusPx.remove(view) ?: return
          applyNow(api, view, latestPx)
        }

        override fun onViewDetachedFromWindow(view: View) = Unit
      }
      pendingAttachListeners[decorView] = listener
      decorView.addOnAttachStateChangeListener(listener)
    }
    return true
  }

  private fun applyNow(api: ReflectionHandles, view: View, radiusPx: Int): Boolean =
    runCatching {
      pendingRadiusPx.remove(view)
      if (radiusPx <= 0) {
        api.semSetBlurInfo.invoke(view, null)
        view.background = ColorDrawable(Color.TRANSPARENT)
      } else {
        val builder = api.builderCtor.newInstance(BLUR_MODE_WINDOW)
        api.setRadius.invoke(builder, radiusPx.coerceIn(1, MAX_SEM_BLUR_PX))
        api.setBackgroundColor.invoke(builder, Color.TRANSPARENT)
        val info = api.build.invoke(builder)
        api.semSetBlurInfo.invoke(view, info)
      }
      view.invalidate()
      true
    }.getOrDefault(false)
}

/**
 * Configures MainActivity's window in onCreate (before and after super.onCreate) when window glass
 * is enabled, without calling Activity.setTranslucent(true) so Android keeps the Activity's
 * launcher task occluded while SurfaceFlinger reveals the live wallpaper behind our window.
 */
object T3WindowGlassHost {
  private const val GLASS_PREFS = "t3_window_glass"
  private const val KEY_ENABLED = "enabled"
  private const val KEY_RESTORE_PATH = "restore_path"
  private const val KEY_BLUR_DP = "blur_dp"

  @JvmStatic
  fun isEnabled(context: Context): Boolean =
    context.getSharedPreferences(GLASS_PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)

  @JvmStatic
  fun blurDp(context: Context): Double =
    context.getSharedPreferences(GLASS_PREFS, Context.MODE_PRIVATE).getFloat(KEY_BLUR_DP, 0f).toDouble()

  @JvmStatic
  fun saveState(context: Context, enabled: Boolean, blurDp: Double) {
    // Synchronously flush so an immediate relaunch reads the new mode in MainActivity.onCreate.
    context.getSharedPreferences(GLASS_PREFS, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_ENABLED, enabled)
      .putFloat(KEY_BLUR_DP, blurDp.toFloat())
      .commit()
  }

  @JvmStatic
  fun configureWindow(activity: Activity) {
    if (!isEnabled(activity)) return
    val window = activity.window
    window.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
    window.setFormat(PixelFormat.TRANSLUCENT)
    window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WALLPAPER)
    // configureWindow runs before and after super.onCreate(). Reading the decor view or writing
    // the window attributes before onCreate installs the decor early and locks pre-AppTheme
    // window features, which surfaces the native ActionBar. Only act once the decor exists.
    val decor = window.peekDecorView() ?: return
    applyBlur(activity, blurDp(activity))
    decor.post {
      if (isEnabled(activity)) {
        applyBlur(activity, blurDp(activity))
      }
    }
  }

  @JvmStatic
  fun applyBlur(activity: Activity, blurDp: Double) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val window = activity.window
    if (window.peekDecorView() == null) return
    val decor = window.peekDecorView() ?: return
    val px = if (blurSupported(activity) && blurDp > 0.0) {
      (blurDp.coerceIn(0.0, 120.0) * activity.resources.displayMetrics.density).toInt()
    } else {
      0
    }
    if (activity.windowManager.isCrossWindowBlurEnabled) {
      val lp = window.attributes
      if (px > 0) {
        window.addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
        lp.blurBehindRadius = px
      } else {
        window.clearFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
        lp.blurBehindRadius = 0
      }
      window.attributes = lp
      window.setBackgroundBlurRadius(px)
    }
    if (SamsungWindowBlur.isAvailable()) {
      SamsungWindowBlur.apply(decor, if (SamsungWindowBlur.isSupported(activity)) px else 0)
    }
  }

  @JvmStatic
  fun blurSupported(activity: Activity): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
      (activity.windowManager.isCrossWindowBlurEnabled || SamsungWindowBlur.isSupported(activity))

  @JvmStatic
  fun saveRestorePath(context: Context, path: String?) {
    context.getSharedPreferences(GLASS_PREFS, Context.MODE_PRIVATE)
      .edit().putString(KEY_RESTORE_PATH, path).commit()
  }

  /** One-shot: the route to reopen after a window-flag relaunch. */
  @JvmStatic
  fun consumeRestorePath(context: Context): String? {
    val prefs = context.getSharedPreferences(GLASS_PREFS, Context.MODE_PRIVATE)
    val path = prefs.getString(KEY_RESTORE_PATH, null)
    if (path != null) prefs.edit().remove(KEY_RESTORE_PATH).commit()
    return path
  }

  @JvmStatic
  fun relaunch(activity: Activity) {
    val intent = Intent(activity, activity.javaClass)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
    val options = relaunchOptions(currentDisplayId(activity))?.toBundle()
    activity.startActivity(intent, options)
    activity.finish()
    @Suppress("DEPRECATION")
    activity.overridePendingTransition(0, 0)
  }

  private fun currentDisplayId(activity: Activity): Int {
    val display = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      runCatching { activity.display }.getOrNull()
    } else {
      null
    }
    @Suppress("DEPRECATION")
    return (display ?: activity.windowManager.defaultDisplay).displayId
  }

  private fun relaunchOptions(displayId: Int): ActivityOptions? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
    if (displayId == Display.DEFAULT_DISPLAY || displayId == Display.INVALID_DISPLAY) return null
    return ActivityOptions.makeBasic().setLaunchDisplayId(displayId)
  }
}

object T3BackdropPhoto {
  private const val PREFS = "t3_backdrop_photo"
  private const val KEY_PATH = "path"
  private const val FILE_NAME = "backdrop-photo.img"

  fun read(context: Context): String? {
    val path = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_PATH, null)
    return path?.takeIf { java.io.File(it).isFile }?.let { "file://$it" }
  }

  fun save(context: Context, uriString: String): String? = runCatching {
    val target = java.io.File(context.filesDir, FILE_NAME)
    val input = context.contentResolver.openInputStream(android.net.Uri.parse(uriString))
      ?: return@runCatching null
    input.use { source -> target.outputStream().use { source.copyTo(it) } }
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit().putString(KEY_PATH, target.absolutePath).commit()
    "file://${target.absolutePath}"
  }.getOrNull()

  fun clear(context: Context) {
    java.io.File(context.filesDir, FILE_NAME).delete()
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY_PATH).commit()
  }
}

/**
 * See-through window, AGSL Liquid Glass surfaces, and Pywal/desktop colors for Android.
 */
class T3WindowGlassModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3WindowGlass")
    Events("onDesktopColorsChange", "onWallpaperColorsChange")

    Function("readDesktopColors") {
      appContext.reactContext
        ?.getSharedPreferences(DESKTOP_COLORS_PREFS, Context.MODE_PRIVATE)
        ?.getString(DESKTOP_COLORS_KEY, null)
    }

    Function("clearDesktopColors") {
      appContext.reactContext
        ?.getSharedPreferences(DESKTOP_COLORS_PREFS, Context.MODE_PRIVATE)
        ?.edit()
        ?.remove(DESKTOP_COLORS_KEY)
        ?.apply()
    }

    // User-picked wallpaper frame: copied into app storage so the picker's cache entry can expire.
    Function("readBackdropPhotoUri") {
      val context = appContext.reactContext ?: return@Function null
      T3BackdropPhoto.read(context)
    }

    AsyncFunction("saveBackdropPhoto") { uriString: String ->
      val context = appContext.reactContext ?: return@AsyncFunction null
      T3BackdropPhoto.save(context, uriString)
    }

    Function("consumeRestorePath") {
      appContext.reactContext?.let { T3WindowGlassHost.consumeRestorePath(it) }
    }

    Function("clearBackdropPhotoUri") {
      appContext.reactContext?.let { T3BackdropPhoto.clear(it) }
    }

    // PowerManager forecast 10s ahead; 1.0 = throttling threshold. NaN when unsupported (< API 30).
    Function("thermalHeadroom") {
      val context = appContext.reactContext ?: return@Function Double.NaN
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return@Function Double.NaN
      val power = context.getSystemService(Context.POWER_SERVICE) as? android.os.PowerManager
      (power?.getThermalHeadroom(10) ?: Float.NaN).toDouble()
    }

    // Motion-only 120Hz vote: ask for 120 while content moves, release to 60 at rest.
    AsyncFunction("setMotionRefresh") { moving: Boolean ->
      val window = appContext.currentActivity?.window ?: return@AsyncFunction false
      val attributes = window.attributes
      attributes.preferredRefreshRate = if (moving) 120f else 60f
      window.attributes = attributes
      true
    }.runOnQueue(Queues.MAIN)

    Function("saveDesktopColors") { json: String ->
      val context = appContext.reactContext ?: return@Function false
      saveAndNotifyColors(context, json)
      true
    }

    AsyncFunction("extractWallpaperColors") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      val json = PywalExtractor.extractWallpaperColorsJson(context) ?: return@AsyncFunction null
      saveAndNotifyColors(context, json)
      json
    }

    // Reads WallpaperColors without persisting them over the Desktop palette.
    AsyncFunction("peekWallpaperColors") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      PywalExtractor.peekWallpaperJson(context)
    }

    AsyncFunction("extractColorsFromImageUri") { uriString: String ->
      val context = appContext.reactContext ?: return@AsyncFunction null
      val json = PywalExtractor.extractColorsFromImageUri(context, uriString) ?: return@AsyncFunction null
      saveAndNotifyColors(context, json)
      json
    }

    AsyncFunction("setGlass") { enabled: Boolean, blurDp: Double, restorePath: String? ->
      val activity = appContext.currentActivity ?: return@AsyncFunction state(null)
      val wasEnabled = T3WindowGlassHost.isEnabled(activity)
      val hasWallpaperFlag =
        (activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SHOW_WALLPAPER) != 0
      T3WindowGlassHost.saveState(activity, enabled, blurDp)

      val needsRelaunch = (wasEnabled != enabled) || (enabled && !hasWallpaperFlag)
      if (needsRelaunch) {
        // Relaunch so MainActivity configures FLAG_SHOW_WALLPAPER cleanly without setTranslucent(true),
        // preventing Launcher/Recents tasks underneath from bleeding through clear glass.
        // The relaunch clears the task, so remember the route the user toggled from.
        T3WindowGlassHost.saveRestorePath(activity, restorePath)
        activity.window.decorView.post { T3WindowGlassHost.relaunch(activity) }
        return@AsyncFunction state(activity) + ("relaunching" to true)
      }

      if (enabled) {
        T3WindowGlassHost.applyBlur(activity, blurDp)
      } else {
        T3WindowGlassHost.applyBlur(activity, 0.0)
      }
      state(activity) + ("relaunching" to false)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("state") { -> state(appContext.currentActivity) }.runOnQueue(Queues.MAIN)

    View(Z0LiquidGlassView::class) {
      Prop("kind") { view: Z0LiquidGlassView, value: String -> view.setKind(value) }
      Prop("preset") { view: Z0LiquidGlassView, value: String -> view.setPreset(value) }
      Prop("material") { view: Z0LiquidGlassView, value: String -> view.setMaterial(value) }
      Prop("intensity") { view: Z0LiquidGlassView, value: Double -> view.setIntensity(value) }
      Prop("blurRadius") { view: Z0LiquidGlassView, value: Double -> view.setBlurRadius(value) }
      Prop("cornerRadius") { view: Z0LiquidGlassView, value: Double -> view.setCornerRadius(value) }
      Prop("tintColor") { view: Z0LiquidGlassView, value: String -> view.setTintColor(value) }
      Prop("accentColor") { view: Z0LiquidGlassView, value: String -> view.setAccentColor(value) }
      Prop("reduceMotion") { view: Z0LiquidGlassView, value: Boolean -> view.setReduceMotion(value) }
      Prop("photoUri") { view: Z0LiquidGlassView, value: String? -> view.setPhotoUri(value) }
      Prop("captureBackdrop") { view: Z0LiquidGlassView, value: Boolean ->
        view.setCaptureBackdrop(value)
      }
    }

    // Unfiltered observers fire once per event name, so each event owns its own start/stop.
    OnStartObserving("onDesktopColorsChange") {
      desktopColorsListener = { json -> sendEvent("onDesktopColorsChange", mapOf("colors" to json)) }
    }
    OnStopObserving("onDesktopColorsChange") { desktopColorsListener = null }
    OnStartObserving("onWallpaperColorsChange") { startWallpaperColorsWatch() }
    OnStopObserving("onWallpaperColorsChange") { stopWallpaperColorsWatch() }
    OnDestroy {
      desktopColorsListener = null
      stopWallpaperColorsWatch()
      shutdownWallpaperExecutor()
    }
  }

  @Volatile private var wallpaperColorsListener: WallpaperManager.OnColorsChangedListener? = null
  private var wallpaperColorsManager: WallpaperManager? = null

  // Binder IPC (getWallpaperColors / wallpaperInfo) and colour work stay off the main looper.
  // One worker serialises reads; `wallpaperPeekPending` coalesces bursts (Wallpaper Engine can
  // fire many colour changes) into a single trailing read of the latest state.
  private var wallpaperExecutor: ExecutorService? = null
  private val wallpaperPeekPending = AtomicBoolean(false)

  @Synchronized
  private fun obtainWallpaperExecutor(): ExecutorService =
    wallpaperExecutor?.takeUnless { it.isShutdown } ?: Executors.newSingleThreadExecutor { runnable ->
      Thread(runnable, "t3-wallpaper-colors").apply { isDaemon = true }
    }.also { wallpaperExecutor = it }

  @Synchronized
  private fun shutdownWallpaperExecutor() {
    wallpaperExecutor?.shutdownNow()
    wallpaperExecutor = null
    wallpaperPeekPending.set(false)
  }

  private fun scheduleWallpaperPeek(context: Context) {
    if (!wallpaperPeekPending.compareAndSet(false, true)) return
    try {
      obtainWallpaperExecutor().execute {
        // Clear before reading so a change during the read schedules one more pass.
        wallpaperPeekPending.set(false)
        if (wallpaperColorsListener == null) return@execute
        val json = runCatching { PywalExtractor.peekWallpaperJson(context) }.getOrNull()
          ?: return@execute
        if (wallpaperColorsListener == null) return@execute
        runCatching { sendEvent("onWallpaperColorsChange", mapOf("colors" to json)) }
      }
    } catch (_: RejectedExecutionException) {
      wallpaperPeekPending.set(false)
    }
  }

  // `colors` is the peek payload: diagnostics always, palette fields only when the seed is usable.
  private fun startWallpaperColorsWatch() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1 || wallpaperColorsListener != null) return
    val context = appContext.reactContext?.applicationContext ?: return
    val manager = runCatching { WallpaperManager.getInstance(context) }.getOrNull() ?: return
    // The callback only flags work; the read itself happens on the wallpaper worker.
    val listener = WallpaperManager.OnColorsChangedListener { _, which ->
      if ((which and WallpaperManager.FLAG_SYSTEM) == 0) return@OnColorsChangedListener
      scheduleWallpaperPeek(context)
    }
    runCatching { manager.addOnColorsChangedListener(listener, Handler(Looper.getMainLooper())) }
      .onSuccess {
        wallpaperColorsListener = listener
        wallpaperColorsManager = manager
      }
  }

  // Unregisters on the manager it registered with, so a torn-down React context cannot leak it.
  private fun stopWallpaperColorsWatch() {
    val listener = wallpaperColorsListener ?: return
    val manager = wallpaperColorsManager
    wallpaperColorsListener = null
    wallpaperColorsManager = null
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1 || manager == null) return
    runCatching { manager.removeOnColorsChangedListener(listener) }
  }

  private fun saveAndNotifyColors(context: Context, json: String) {
    context.getSharedPreferences(DESKTOP_COLORS_PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(DESKTOP_COLORS_KEY, json)
      .apply()
    desktopColorsListener?.invoke(json)
  }

  private fun state(activity: Activity?): Map<String, Any> = mapOf(
    "blurSupported" to (activity != null && T3WindowGlassHost.blurSupported(activity)),
    "showsWallpaper" to (
      activity != null &&
        (activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SHOW_WALLPAPER) != 0
      ),
  )

  companion object {
    @Volatile
    internal var desktopColorsListener: ((String) -> Unit)? = null
  }
}

/**
 * Receives desktop colors, for example from a dotfiles hook on the computer:
 *
 *   adb shell am broadcast -f 0x20 -n <package>/expo.modules.z0windowglass.T3DesktopColorsReceiver \
 *     --es surface 181f23 --es onSurface d1deda --es primary c8be72
 *
 * Every string extra is stored as-is; the app validates the roles it understands.
 */
class T3DesktopColorsReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val extras = intent.extras ?: return
    val colors = JSONObject()
    for (key in extras.keySet()) {
      extras.getString(key)?.let { colors.put(key, it) }
    }
    if (colors.length() == 0) return
    val json = colors.toString()
    context.getSharedPreferences(DESKTOP_COLORS_PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(DESKTOP_COLORS_KEY, json)
      .apply()
    T3WindowGlassModule.desktopColorsListener?.invoke(json)
    resultCode = 1
  }
}
