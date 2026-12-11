package expo.modules.z0windowglass

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.Shader
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.view.Choreographer
import android.view.View
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Hardware-accelerated Android surface implementing two-plane Honest Glass:
 *
 * - `backdrop` (Plane A): Full-screen AGSL shader over Wallpaper Engine combining Hyprglass presets
 *   (`clear`, `frost`, `milk`, `smoke`, `prism`) with ElementalUI procedural materials
 *   (`water`, `quartz`, `slate`, `basalt`, `limestone`) and tilt-driven specular highlights.
 * - `lens` (Plane B): scrim + AGSL rounded-rect liquid glass rim, Fresnel specular highlight,
 *   bevel shadow, and chromatic fringe. Blur comes from the window or backdrop RenderEffect;
 *   the lens never re-draws the view tree behind it.
 */
class Z0LiquidGlassView(context: Context, appContext: AppContext) :
  ExpoView(context, appContext),
  SensorEventListener {

  private var kind = "backdrop"
  private var preset = "clear"
  private var material = "none"
  private var intensity = 0.65f
  private var blurRadiusDp = 24f
  private var cornerRadiusDp = 0f
  private var tintColor = Color.TRANSPARENT
  private var accentColor = Color.parseColor("#d7b986")
  private var reduceMotion = false
  private var captureBackdrop = true
  private var photoUri: String? = null
  private var photoBitmap: Bitmap? = null
  private val photoRect = RectF()

  private val clipPath = Path()
  private val clipRect = RectF()
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val drawLoc = IntArray(2)

  private var lightX = -0.58f
  private var lightY = -0.62f
  private var lightZ = 0.52f
  // Shader clock only advances while the frame loop runs, so a settled view holds a static frame.
  private var shaderClockMs = 0L
  private var lastClockMs = 0L
  private val motionGate = Z0MotionGate()
  private var lastThermalCheckMs = 0L
  private var thermalThrottled = false

  private val sensorManager = context.getSystemService(SensorManager::class.java)
  private val rotSensor = sensorManager?.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR)
  private var sensorRegistered = false

  private var choreographerRunning = false
  private var lastChoreographerMs = 0L
  private var lastSensorInvalidateMs = 0L
  private val frameCallback = object : Choreographer.FrameCallback {
    override fun doFrame(frameTimeNanos: Long) {
      if (!choreographerRunning) return
      val now = SystemClock.uptimeMillis()
      if (!motionGate.isMoving(now) || !canAnimateNow()) {
        // Settled (or no longer eligible): stop, do NOT re-post. 0 vsync callbacks at rest.
        stopChoreographer()
        return
      }
      shaderClockMs += min(now - lastClockMs, 100L)
      lastClockMs = now
      if (now - lastChoreographerMs >= 42L) {
        lastChoreographerMs = now
        invalidate()
      }
      Choreographer.getInstance().postFrameCallback(this)
    }
  }

  private val agslHelper = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) AgslHelper() else null

  init {
    setWillNotDraw(false)
  }

  fun setKind(value: String) {
    if (kind != value) {
      kind = value
      applyPhotoBlur()
      syncRuntimeHooks()
      wakeMotion()
      invalidate()
    }
  }

  fun setPreset(value: String) {
    if (preset != value) {
      preset = value
      syncRuntimeHooks()
      wakeMotion()
      invalidate()
    }
  }

  fun setMaterial(value: String) {
    if (material != value) {
      material = value
      syncRuntimeHooks()
      wakeMotion()
      invalidate()
    }
  }

  fun setIntensity(value: Double) {
    val clamped = value.toFloat().coerceIn(0f, 1f)
    if (abs(intensity - clamped) > 0.005f) {
      intensity = clamped
      invalidate()
    }
  }

  fun setBlurRadius(value: Double) {
    val clamped = value.toFloat().coerceIn(0f, 64f)
    if (abs(blurRadiusDp - clamped) > 0.1f) {
      blurRadiusDp = clamped
      applyPhotoBlur()
      invalidate()
    }
  }

  /**
   * User-picked wallpaper frame. Live wallpapers can't be blurred when the OS reports
   * `isCrossWindowBlurEnabled == false`, so the frame is drawn under the tint and blurred with a
   * hardware RenderEffect. The blur radius is `blurRadius`, driven by Blur strength.
   */
  fun setPhotoUri(value: String?) {
    if (photoUri == value) return
    photoUri = value
    photoBitmap = null
    applyPhotoBlur()
    invalidate()
    val path = value?.removePrefix("file://") ?: return
    Thread {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(path, bounds)
      var sample = 1
      while (bounds.outWidth / (sample * 2) >= 1080) sample *= 2
      val bitmap = BitmapFactory.decodeFile(
        path,
        BitmapFactory.Options().apply { inSampleSize = sample },
      )
      post {
        if (photoUri == value) {
          photoBitmap = bitmap
          applyPhotoBlur()
          invalidate()
        }
      }
    }.start()
  }

  private fun applyPhotoBlur() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val px = blurRadiusDp * resources.displayMetrics.density
    val effect = if ((kind == "backdrop" || kind == "preview") && photoBitmap != null && px > 0.5f) {
      RenderEffect.createBlurEffect(px, px, Shader.TileMode.CLAMP)
    } else {
      null
    }
    setRenderEffect(effect)
  }

  private fun drawPhoto(canvas: Canvas) {
    val bitmap = photoBitmap ?: return
    if (kind != "backdrop" && kind != "preview") return
    val scale = maxOf(width.toFloat() / bitmap.width, height.toFloat() / bitmap.height)
    val w = bitmap.width * scale
    val h = bitmap.height * scale
    photoRect.set((width - w) / 2f, (height - h) / 2f, (width + w) / 2f, (height + h) / 2f)
    canvas.drawBitmap(bitmap, null, photoRect, null)
  }

  fun setCornerRadius(value: Double) {
    val clamped = value.toFloat().coerceIn(0f, 200f)
    if (abs(cornerRadiusDp - clamped) > 0.1f) {
      cornerRadiusDp = clamped
      updateClipPath()
      invalidate()
    }
  }

  fun setTintColor(value: String) {
    val parsed = parseColorSafe(value, Color.TRANSPARENT)
    if (tintColor != parsed) {
      tintColor = parsed
      invalidate()
    }
  }

  fun setAccentColor(value: String) {
    val parsed = parseColorSafe(value, Color.parseColor("#d7b986"))
    if (accentColor != parsed) {
      accentColor = parsed
      invalidate()
    }
  }

  fun setReduceMotion(value: Boolean) {
    if (reduceMotion != value) {
      reduceMotion = value
      syncRuntimeHooks()
      invalidate()
    }
  }

  // Lens surfaces no longer snapshot the view tree behind them (that re-entered
  // View.draw() from onPreDraw across Fabric/Compose/ScreenStack and caused redraw thrash).
  // The prop stays for JS callers; blur comes from the window / backdrop RenderEffect.
  fun setCaptureBackdrop(value: Boolean) {
    if (captureBackdrop != value) {
      captureBackdrop = value
      invalidate()
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    syncRuntimeHooks()
  }

  override fun onDetachedFromWindow() {
    stopChoreographer()
    unregisterSensor()
    motionGate.reset()
    super.onDetachedFromWindow()
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    syncRuntimeHooks(visibility == VISIBLE)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    updateClipPath()
  }

  private fun updateClipPath() {
    val w = width.toFloat()
    val h = height.toFloat()
    clipRect.set(0f, 0f, w, h)
    clipPath.reset()
    val radiusPx = min(cornerRadiusDp * resources.displayMetrics.density, min(w, h) * 0.5f)
    if (radiusPx > 0f) {
      clipPath.addRoundRect(clipRect, radiusPx, radiusPx, Path.Direction.CW)
    } else {
      clipPath.addRect(clipRect, Path.Direction.CW)
    }
  }

  private fun syncRuntimeHooks(windowVisible: Boolean = isShown) {
    val active = isAttachedToWindow && windowVisible && preset != "off"
    // Static by default: the loop is started only by wakeMotion() (tilt delta / prop transition)
    // and stops itself once settled (<= 24fps while awake). Here we only tear down.
    if (!canAnimateNow(windowVisible)) {
      stopChoreographer()
      if (!active) motionGate.reset()
    }

    val wantsSensor = Z0MotionGate.wantsSensor(isAttachedToWindow, windowVisible, preset, material, kind, reduceMotion)
    if (wantsSensor) registerSensor() else unregisterSensor()
  }

  private fun canAnimateNow(windowVisible: Boolean = isShown): Boolean =
    Z0MotionGate.canAnimate(isAttachedToWindow, windowVisible, preset, material, kind, reduceMotion, thermalThrottled)

  /** Real motion or prop transition: run the loop for one settle window, then it stops itself. */
  private fun wakeMotion() {
    motionGate.pulse(SystemClock.uptimeMillis())
    if (canAnimateNow()) startChoreographer()
  }

  private fun startChoreographer() {
    if (choreographerRunning) return
    choreographerRunning = true
    lastClockMs = SystemClock.uptimeMillis()
    Choreographer.getInstance().postFrameCallback(frameCallback)
  }

  private fun stopChoreographer() {
    if (!choreographerRunning) return
    choreographerRunning = false
    Choreographer.getInstance().removeFrameCallback(frameCallback)
  }

  private fun registerSensor() {
    if (sensorRegistered || rotSensor == null) return
    sensorRegistered = sensorManager?.registerListener(
      this,
      rotSensor,
      SensorManager.SENSOR_DELAY_UI,
    ) == true
  }

  private fun unregisterSensor() {
    if (!sensorRegistered) return
    sensorManager?.unregisterListener(this)
    sensorRegistered = false
  }

  override fun onSensorChanged(event: SensorEvent) {
    if (event.values.size < 3) return
    val rx = event.values[0].coerceIn(-1f, 1f)
    val ry = event.values[1].coerceIn(-1f, 1f)
    val lx = (-0.52f + ry * 0.65f)
    val ly = (-0.58f - rx * 0.55f)
    val lz = 0.58f
    val len = sqrt(lx * lx + ly * ly + lz * lz).coerceAtLeast(0.001f)
    lightX = lx / len
    lightY = ly / len
    lightZ = lz / len
    val now = SystemClock.uptimeMillis()
    // Thermal state is otherwise only re-read in onDraw, which never runs at rest (self-limits to 2s).
    maybeUpdateThermalThrottle()
    // Sub-deadband sensor noise is dropped: no invalidate, no vsync wake.
    if (!motionGate.onSensorSample(rx, ry, now)) return
    if (!canAnimateNow()) return
    wakeMotion()
    if (now - lastSensorInvalidateMs >= 42L) {
      lastSensorInvalidateMs = now
      invalidate()
    }
  }

  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

  private fun maybeUpdateThermalThrottle() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    val now = SystemClock.uptimeMillis()
    if (now - lastThermalCheckMs < 2000L) return
    lastThermalCheckMs = now
    val pm = context.getSystemService(PowerManager::class.java) ?: return
    val headroom = runCatching { pm.getThermalHeadroom(0) }.getOrNull() ?: return
    if (headroom.isNaN()) return
    val next = headroom >= 0.88f
    if (next != thermalThrottled) {
      thermalThrottled = next
      syncRuntimeHooks()
    }
  }

  override fun onDraw(canvas: Canvas) {
    if (width <= 0 || height <= 0) return
    if (kind == "preview") {
      // Settings preview strip: crisp bands + grid blurred by resolution reduction (a picked
      // frame is RenderEffect-blurred), so Blur strength is real and measurable.
      val save = canvas.save()
      canvas.clipPath(clipPath)
      if (photoBitmap != null) drawPhoto(canvas) else drawBlurredPreviewPattern(canvas)
      canvas.restoreToCount(save)
      return
    }
    if (preset == "off") return
    maybeUpdateThermalThrottle()

    val saveCount = canvas.save()
    canvas.clipPath(clipPath)
    drawPhoto(canvas)

    val radiusPx = min(cornerRadiusDp * resources.displayMetrics.density, min(width, height) * 0.5f)
    getLocationInWindow(drawLoc)

    val drewShader = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && canvas.isHardwareAccelerated) {
      agslHelper?.draw(
        canvas = canvas,
        paint = paint,
        kind = kind,
        preset = preset,
        material = material,
        width = width.toFloat(),
        height = height.toFloat(),
        offsetX = drawLoc[0].toFloat(),
        offsetY = drawLoc[1].toFloat(),
        density = resources.displayMetrics.density,
        intensity = intensity,
        radiusPx = radiusPx,
        timeSec = if (reduceMotion || thermalThrottled) 0f else shaderClockMs / 1000f,
        lightX = lightX,
        lightY = lightY,
        lightZ = lightZ,
        tintColor = tintColor,
        accentColor = accentColor,
      ) == true
    } else {
      false
    }

    if (!drewShader) {
      drawFallback(canvas, radiusPx)
    }

    canvas.restoreToCount(saveCount)
  }

  /**
   * Settings preview: the pattern is rasterised at 1/s resolution (s grows with the blur radius)
   * and bilinearly upscaled. That is a deterministic area-average blur that does not depend on the
   * OEM allowing RenderEffect, so the Blur strength slider always visibly (and measurably) blurs.
   */
  private fun drawBlurredPreviewPattern(canvas: Canvas) {
    val px = blurRadiusDp * resources.displayMetrics.density
    if (px <= 0.5f) {
      drawPreviewPattern(canvas, width.toFloat(), height.toFloat())
      return
    }
    val s = maxOf(1f, px / 3f)
    val bw = maxOf(1, Math.ceil((width / s).toDouble()).toInt())
    val bh = maxOf(1, Math.ceil((height / s).toDouble()).toInt())
    val small = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
    val sc = Canvas(small)
    sc.scale(bw / width.toFloat(), bh / height.toFloat())
    drawPreviewPattern(sc, width.toFloat(), height.toFloat())
    canvas.drawBitmap(small, null, RectF(0f, 0f, width.toFloat(), height.toFloat()), previewPaint)
    small.recycle()
  }

  private val previewPaint = Paint(Paint.FILTER_BITMAP_FLAG)

  private fun drawPreviewPattern(canvas: Canvas, w: Float, h: Float) {
    val density = resources.displayMetrics.density
    val bands = intArrayOf(
      accentColor,
      if (tintColor != Color.TRANSPARENT) tintColor else Color.rgb(24, 32, 38),
      Color.WHITE,
      Color.rgb(12, 14, 18),
    )
    val bw = w / bands.size
    bands.forEachIndexed { i, c ->
      paint.color = c
      canvas.drawRect(i * bw, 0f, (i + 1) * bw, h, paint)
    }
    val step = 12f * density
    paint.strokeWidth = 2f * density
    var x = -h
    while (x < w) {
      paint.color = if (((x / step).toInt() and 1) == 0) Color.BLACK else Color.WHITE
      canvas.drawLine(x, h, x + h, 0f, paint)
      x += step
    }
    paint.color = Color.WHITE
  }

  private fun drawFallback(canvas: Canvas, radiusPx: Float) {
    val w = width.toFloat()
    val h = height.toFloat()
    val topAlpha = if (kind == "lens") (0.36f + 0.25f * intensity) else (0.08f + 0.12f * intensity)
    val baseColor = if (tintColor != Color.TRANSPARENT) tintColor else Color.rgb(18, 22, 26)
    val topCol = Color.argb((topAlpha * 255).toInt().coerceIn(0, 255), Color.red(baseColor), Color.green(baseColor), Color.blue(baseColor))
    val botCol = Color.argb((topAlpha * 0.65f * 255).toInt().coerceIn(0, 255), Color.red(baseColor), Color.green(baseColor), Color.blue(baseColor))
    paint.shader = LinearGradient(0f, 0f, w, h, topCol, botCol, Shader.TileMode.CLAMP)
    canvas.drawRect(0f, 0f, w, h, paint)
    paint.shader = null

    if (kind == "lens") {
      borderPaint.strokeWidth = 1.25f * resources.displayMetrics.density
      borderPaint.color = Color.argb(if (preset == "prism") 160 else 95, Color.red(accentColor), Color.green(accentColor), Color.blue(accentColor))
      val inset = borderPaint.strokeWidth * 0.5f
      canvas.drawRoundRect(inset, inset, w - inset, h - inset, radiusPx, radiusPx, borderPaint)
    }
  }

  companion object {
    @JvmStatic
    var isCapturing = false
      internal set

    private fun parseColorSafe(raw: String, fallback: Int): Int {
      val clean = raw.trim()
      if (clean.isEmpty()) return fallback
      // Accept #RRGGBBAA (CSS order) or #RRGGBB; Color.parseColor expects #AARRGGBB.
      if (clean.startsWith("#") && clean.length == 9) {
        val rrggbb = clean.substring(1, 7)
        val aa = clean.substring(7, 9)
        return runCatching { Color.parseColor("#$aa$rrggbb") }.getOrDefault(fallback)
      }
      return runCatching { Color.parseColor(clean) }.getOrDefault(fallback)
    }
  }
}
