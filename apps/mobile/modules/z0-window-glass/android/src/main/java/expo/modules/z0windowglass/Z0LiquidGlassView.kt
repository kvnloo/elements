package expo.modules.z0windowglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.RuntimeShader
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
import android.view.ViewGroup
import android.view.ViewTreeObserver
import androidx.annotation.RequiresApi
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
 * - `lens` (Plane B): Real GPU blur (`RenderEffect.createBlurEffect` on a half-resolution `RenderNode`
 *   capturing underlying app content safely without self-recursion) overlaid with an AGSL
 *   rounded-rect liquid glass rim, Fresnel specular highlight, bevel shadow, and chromatic fringe.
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

  private val clipPath = Path()
  private val clipRect = RectF()
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val drawLoc = IntArray(2)

  private var lightX = -0.58f
  private var lightY = -0.62f
  private var lightZ = 0.52f
  private val startTimeMs = SystemClock.uptimeMillis()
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
      if (now - lastChoreographerMs >= 16L) {
        lastChoreographerMs = now
        invalidate()
      }
      Choreographer.getInstance().postFrameCallback(this)
    }
  }

  private val blurHelper = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) LensBlurHelper() else null
  private val agslHelper = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) AgslHelper() else null

  private var preDrawAttached = false
  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && shouldCaptureLensBlur()) {
      blurHelper?.captureBehind(
        target = this,
        blurPx = effectiveBlurPx(),
      )
    }
    true
  }

  init {
    setWillNotDraw(false)
  }

  fun setKind(value: String) {
    if (kind != value) {
      kind = value
      syncRuntimeHooks()
      invalidate()
    }
  }

  fun setPreset(value: String) {
    if (preset != value) {
      preset = value
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) blurHelper?.invalidateSchedule()
      syncRuntimeHooks()
      invalidate()
    }
  }

  fun setMaterial(value: String) {
    if (material != value) {
      material = value
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) blurHelper?.invalidateSchedule()
      syncRuntimeHooks()
      invalidate()
    }
  }

  fun setIntensity(value: Double) {
    val clamped = value.toFloat().coerceIn(0f, 1f)
    if (abs(intensity - clamped) > 0.005f) {
      intensity = clamped
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) blurHelper?.invalidateSchedule()
      invalidate()
    }
  }

  fun setBlurRadius(value: Double) {
    val clamped = value.toFloat().coerceIn(0f, 48f)
    if (abs(blurRadiusDp - clamped) > 0.1f) {
      blurRadiusDp = clamped
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) blurHelper?.invalidateSchedule()
      invalidate()
    }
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

  fun setCaptureBackdrop(value: Boolean) {
    if (captureBackdrop != value) {
      captureBackdrop = value
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        if (value) blurHelper?.invalidateSchedule() else blurHelper?.discard()
      }
      syncRuntimeHooks()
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
    detachPreDraw()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      blurHelper?.discard()
    }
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
    if (active && kind == "lens" && captureBackdrop && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      attachPreDraw()
    } else {
      detachPreDraw()
    }

    val wantsAnimation = active && !reduceMotion && !thermalThrottled && (material == "water" || preset == "prism")
    if (wantsAnimation) startChoreographer() else stopChoreographer()

    val wantsSensor = active && !reduceMotion && (material == "quartz" || preset == "prism")
    if (wantsSensor) registerSensor() else unregisterSensor()
  }

  private fun attachPreDraw() {
    if (preDrawAttached) return
    viewTreeObserver.addOnPreDrawListener(preDrawListener)
    preDrawAttached = true
  }

  private fun detachPreDraw() {
    if (!preDrawAttached) return
    if (viewTreeObserver.isAlive) {
      viewTreeObserver.removeOnPreDrawListener(preDrawListener)
    }
    preDrawAttached = false
  }

  private fun startChoreographer() {
    if (choreographerRunning) return
    choreographerRunning = true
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
    if (material == "quartz" || preset == "prism") {
      val now = SystemClock.uptimeMillis()
      if (now - lastSensorInvalidateMs >= 33L) {
        lastSensorInvalidateMs = now
        invalidate()
      }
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

  private fun shouldCaptureLensBlur(): Boolean =
    kind == "lens" && captureBackdrop && preset != "off" && isAttachedToWindow && isShown && width > 0 && height > 0 && effectiveBlurPx() > 1f

  private fun effectiveBlurPx(): Float {
    val scale = if (thermalThrottled) 0.55f else 1f
    val presetBoost = when (preset) {
      "milk" -> 1.15f
      "frost", "frosted" -> 1.0f
      "smoke" -> 0.85f
      "prism" -> 0.72f
      else -> 0.55f
    }
    return (blurRadiusDp * resources.displayMetrics.density * intensity * presetBoost * scale).coerceIn(0f, 96f)
  }

  override fun onDraw(canvas: Canvas) {
    if (isCapturing || preset == "off" || width <= 0 || height <= 0) return
    maybeUpdateThermalThrottle()

    val saveCount = canvas.save()
    canvas.clipPath(clipPath)

    if (kind == "lens" && captureBackdrop && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && canvas.isHardwareAccelerated) {
      blurHelper?.drawBlurredBackdrop(canvas)
    }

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
        timeSec = if (reduceMotion || thermalThrottled) 0f else (SystemClock.uptimeMillis() - startTimeMs) / 1000f,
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

  @RequiresApi(Build.VERSION_CODES.S)
  private inner class LensBlurHelper {
    private val blurNode = RenderNode("z0GlassLensBlur")
    private var lastW = 0
    private var lastH = 0
    private var lastBlurPx = -1f
    private var lastCaptureMs = 0L
    private var lastLocX = Int.MIN_VALUE
    private var lastLocY = Int.MIN_VALUE
    private var forceNextCapture = true
    private val viewLoc = IntArray(2)
    private val rootLoc = IntArray(2)
    // Quarter-res RenderNode keeps dock blur silky (<2ms) even at 120Hz screen transitions.
    private val scale = 0.25f

    fun invalidateSchedule() {
      forceNextCapture = true
    }

    fun captureBehind(target: View, blurPx: Float) {
      val decor = target.rootView ?: return
      val w = target.width
      val h = target.height
      if (w <= 0 || h <= 0 || blurPx <= 1f) return
      val scaledW = (w * scale).toInt().coerceAtLeast(1)
      val scaledH = (h * scale).toInt().coerceAtLeast(1)

      if (scaledW != lastW || scaledH != lastH) {
        blurNode.setPosition(0, 0, scaledW, scaledH)
        lastW = scaledW
        lastH = scaledH
        forceNextCapture = true
      }
      val scaledBlur = (blurPx * scale).coerceIn(1f, 36f)
      if (abs(scaledBlur - lastBlurPx) > 0.5f) {
        blurNode.setRenderEffect(
          RenderEffect.createBlurEffect(scaledBlur, scaledBlur, Shader.TileMode.CLAMP),
        )
        lastBlurPx = scaledBlur
        forceNextCapture = true
      }

      target.getLocationInWindow(viewLoc)
      val now = SystemClock.uptimeMillis()
      val movedDuringTransition =
        lastLocX != Int.MIN_VALUE && (abs(viewLoc[0] - lastLocX) > 2 || abs(viewLoc[1] - lastLocY) > 2)
      val minIntervalMs = if (movedDuringTransition) 64L else 48L
      if (!forceNextCapture && blurNode.hasDisplayList() && (now - lastCaptureMs) < minIntervalMs) {
        return
      }
      forceNextCapture = false
      lastCaptureMs = now
      lastLocX = viewLoc[0]
      lastLocY = viewLoc[1]

      val hadDisplayList = blurNode.hasDisplayList()
      isCapturing = true
      try {
        decor.getLocationInWindow(rootLoc)
        val rc = blurNode.beginRecording(scaledW, scaledH)
        try {
          rc.save()
          rc.scale(scale, scale)
          rc.translate(-(viewLoc[0] - rootLoc[0]).toFloat(), -(viewLoc[1] - rootLoc[1]).toFloat())
          drawBehindTarget(decor, target, rc)
          rc.restore()
        } finally {
          blurNode.endRecording()
        }
      } catch (_: Throwable) {
        // Ignore transient invalid state while View hierarchy tears down.
      } finally {
        isCapturing = false
      }
      if (!hadDisplayList && blurNode.hasDisplayList()) {
        target.invalidate()
      }
    }

    fun drawBlurredBackdrop(canvas: Canvas) {
      if (!blurNode.hasDisplayList() || lastW <= 0 || lastH <= 0) return
      val sc = canvas.save()
      canvas.scale(width.toFloat() / lastW.toFloat(), height.toFloat() / lastH.toFloat())
      canvas.drawRenderNode(blurNode)
      canvas.restoreToCount(sc)
    }

    fun discard() {
      blurNode.discardDisplayList()
    }

    private fun isAncestor(potentialAncestor: View, target: View): Boolean {
      if (potentialAncestor !is ViewGroup) return false
      var p = target.parent
      while (p is View) {
        if (p === potentialAncestor) return true
        p = p.parent
      }
      return false
    }

    private fun drawBehindTarget(node: View, target: View, canvas: Canvas) {
      if (node === target || node is Z0LiquidGlassView) return
      if (!isAncestor(node, target)) {
        runCatching { node.draw(canvas) }
        return
      }
      node.background?.draw(canvas)
      val group = node as ViewGroup
      for (i in 0 until group.childCount) {
        val child = group.getChildAt(i)
        if (child === target) break
        if (child.visibility != VISIBLE || child is Z0LiquidGlassView) continue
        val sc = canvas.save()
        canvas.translate((child.left - group.scrollX).toFloat(), (child.top - group.scrollY).toFloat())
        if (!child.matrix.isIdentity) {
          canvas.concat(child.matrix)
        }
        val childIsAncestor = isAncestor(child, target)
        drawBehindTarget(child, target, canvas)
        canvas.restoreToCount(sc)
        if (childIsAncestor) break
      }
    }
  }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private class AgslHelper {
    private val backdropShader = runCatching { RuntimeShader(BACKDROP_AGSL) }.getOrNull()
    private val lensShader = runCatching { RuntimeShader(LENS_AGSL) }.getOrNull()

    fun draw(
      canvas: Canvas,
      paint: Paint,
      kind: String,
      preset: String,
      material: String,
      width: Float,
      height: Float,
      offsetX: Float,
      offsetY: Float,
      density: Float,
      intensity: Float,
      radiusPx: Float,
      timeSec: Float,
      lightX: Float,
      lightY: Float,
      lightZ: Float,
      tintColor: Int,
      accentColor: Int,
    ): Boolean {
      val shader = if (kind == "lens") lensShader else backdropShader
      if (shader == null) return false

      val presetIndex = when (preset) {
        "clear" -> 1f
        "frost", "frosted" -> 2f
        "milk" -> 3f
        "smoke" -> 4f
        "prism" -> 5f
        else -> 0f
      }
      val materialIndex = when (material) {
        "water" -> 1f
        "quartz" -> 2f
        "slate" -> 3f
        "basalt" -> 4f
        "limestone" -> 5f
        else -> 0f
      }

      val tr = Color.red(tintColor) / 255f
      val tg = Color.green(tintColor) / 255f
      val tb = Color.blue(tintColor) / 255f
      val ta = Color.alpha(tintColor) / 255f

      val ar = Color.red(accentColor) / 255f
      val ag = Color.green(accentColor) / 255f
      val ab = Color.blue(accentColor) / 255f

      return runCatching {
        shader.setFloatUniform("uSize", width, height)
        shader.setFloatUniform("uOffset", offsetX, offsetY)
        shader.setFloatUniform("uDensity", density)
        shader.setFloatUniform("uTime", timeSec)
        shader.setFloatUniform("uLight", lightX, lightY, lightZ, 1f)
        shader.setFloatUniform("uTint", tr, tg, tb, ta)
        shader.setFloatUniform("uAccent", ar, ag, ab, 1f)
        shader.setFloatUniform("uParams", presetIndex, materialIndex, intensity, radiusPx)
        paint.shader = shader
        canvas.drawRect(0f, 0f, width, height, paint)
        paint.shader = null
        true
      }.getOrDefault(false)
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

    private const val BACKDROP_AGSL = """
uniform float2 uSize;
uniform float2 uOffset;
uniform float uDensity;
uniform float uTime;
uniform float4 uLight;
uniform float4 uTint;
uniform float4 uAccent;
uniform float4 uParams; // x: preset (1 clear..5 prism), y: material (0 none, 1 water, 2 quartz, 3 slate, 4 basalt, 5 limestone), z: intensity, w: radiusPx

float2 hash2(float2 p) {
  p = float2(dot(p, float2(127.1, 311.7)), dot(p, float2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

float noise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash2(i).x, hash2(i + float2(1.0, 0.0)).x, u.x),
    mix(hash2(i + float2(0.0, 1.0)).x, hash2(i + float2(1.0, 1.0)).x, u.x),
    u.y
  );
}

float waterHeight(float2 p, float t) {
  float h = 0.0;
  h += 0.55 * noise(p * 1.1 + float2(t * 0.14, t * 0.10));
  h += 0.30 * noise(p * 2.3 - float2(t * 0.22, -t * 0.12));
  h += 0.15 * noise(p * 4.7 + float2(-t * 0.32, t * 0.26));
  return h;
}

float ggx(float ndh, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = (ndh * ndh) * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159 * d * d, 0.0005);
}

half4 main(float2 frag) {
  float2 screen = (frag + uOffset) / max(uDensity, 1.0);
  float2 uv = screen / 180.0;
  float2 nrmUv = frag / max(uSize, float2(1.0));
  float preset = uParams.x;
  float mat = uParams.y;
  float intens = clamp(uParams.z, 0.0, 1.0);
  float t = uTime;

  float3 lightDir = normalize(float3(uLight.x, uLight.y, max(uLight.z, 0.25)));
  float3 halfVec = normalize(lightDir + float3(0.0, 0.0, 1.0));
  float3 surN = float3(0.0, 0.0, 1.0);
  float rough = 0.22;
  float glint = 0.0;
  float3 matTint = uAccent.rgb;
  float matAlpha = 0.0;

  if (mat > 0.5 && mat < 1.5) {
    // 1: Water caustics (drifting ridges + liquid sheen)
    float e = 0.04;
    float h = waterHeight(uv * 1.25, t);
    float hx = waterHeight(uv * 1.25 + float2(e, 0.0), t) - h;
    float hy = waterHeight(uv * 1.25 + float2(0.0, e), t) - h;
    surN = normalize(float3(-hx / e * 0.24, -hy / e * 0.24, 1.0));
    rough = 0.08;
    float ridge = 1.0 - abs(2.0 * fract(h * 3.1 + t * 0.06) - 1.0);
    glint = smoothstep(0.76, 1.0, ridge) * 0.72 * (0.45 + 0.55 * noise(uv * 0.9 + t * 0.04));
    matTint = mix(float3(0.45, 0.78, 0.96), uAccent.rgb, 0.45);
    matAlpha = 0.17 * intens;
  } else if (mat >= 1.5 && mat < 2.5) {
    // 2: Quartz Voronoi facets (tilt-reactive crystalline glints)
    float2 qUv = uv * 2.4;
    float2 cell = floor(qUv);
    float2 f = fract(qUv);
    float best = 8.0;
    float second = 8.0;
    float2 bestId = float2(0.0);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        float2 o = float2(float(i), float(j));
        float2 p = o + hash2(cell + o);
        float d = length(p - f);
        if (d < best) {
          second = best;
          best = d;
          bestId = cell + o;
        } else if (d < second) {
          second = d;
        }
      }
    }
    float2 tilt = hash2(bestId * 1.7) * 2.0 - 1.0;
    surN = normalize(float3(tilt * 0.52, 1.0));
    rough = 0.10;
    float edge = 1.0 - smoothstep(0.0, 0.055, second - best);
    glint = edge * 0.65;
    matTint = mix(float3(0.88, 0.92, 0.98), uAccent.rgb, 0.40);
    matAlpha = 0.19 * intens;
  } else if (mat >= 2.5 && mat < 3.5) {
    // 3: Layered Slate striations
    float band = noise(float2(uv.x * 2.2, uv.y * 16.0));
    float gradY = noise(float2(uv.x * 2.2, (uv.y + 0.02) * 16.0)) - band;
    surN = normalize(float3(0.08, gradY * 1.9, 1.0));
    rough = 0.24 + 0.14 * band;
    glint = abs(band - 0.5) * 0.28;
    matTint = mix(float3(0.18, 0.22, 0.28), uAccent.rgb, 0.28);
    matAlpha = 0.24 * intens;
  } else if (mat >= 3.5 && mat < 4.5) {
    // 4: Vesicular Basalt
    float grain = noise(uv * 19.0);
    float pit = smoothstep(0.60, 0.86, noise(uv * 9.5));
    surN = normalize(float3((grain - 0.5) * 0.42, (pit - 0.5) * 0.42, 1.0));
    rough = 0.36;
    glint = pit * 0.28;
    matTint = mix(float3(0.07, 0.08, 0.10), uAccent.rgb, 0.12);
    matAlpha = 0.26 * intens;
  } else if (mat >= 4.5) {
    // 5: Porous Limestone
    float pores = noise(uv * 12.0) * 0.6 + noise(uv * 28.0) * 0.4;
    surN = normalize(float3((pores - 0.5) * 0.32, (pores - 0.5) * 0.26, 1.0));
    rough = 0.42;
    glint = smoothstep(0.66, 0.94, pores) * 0.24;
    matTint = mix(float3(0.80, 0.75, 0.66), uAccent.rgb, 0.28);
    matAlpha = 0.22 * intens;
  }

  float ndh = max(dot(surN, halfVec), 0.0);
  float ndl = max(dot(surN, lightDir), 0.0);
  float spec = min(ggx(ndh, rough) * ndl * 0.11, 0.52);

  // Preset optical optics: tinted / frost grain / blurry milk / smoke veil / liquid glass refraction
  float fineNoise = hash2(frag * 0.45).x;
  float3 presetRgb = uTint.rgb;
  float presetAlpha = 0.0;

  if (preset > 0.5 && preset < 1.5) {
    // clear (Tinted): crisp edge rim over live blurred wallpaper
    float edgeDist = min(min(nrmUv.x, 1.0 - nrmUv.x), min(nrmUv.y, 1.0 - nrmUv.y));
    float subtleRim = exp(-edgeDist * 40.0) * 0.06;
    presetRgb = mix(uTint.rgb, uAccent.rgb, 0.18);
    presetAlpha = (0.08 * intens) + subtleRim;
  } else if (preset >= 1.5 && preset < 2.5) {
    // frost: crystalline micro-grain + cool top sheen
    float topSheen = (1.0 - smoothstep(0.0, 0.35, nrmUv.y)) * 0.06;
    presetRgb = mix(uTint.rgb, float3(0.92, 0.95, 1.0), 0.22);
    presetAlpha = (0.12 + 0.08 * fineNoise) * intens + topSheen;
  } else if (preset >= 2.5 && preset < 3.5) {
    // milk (Blurry): lush pearlescent diffusion haze
    presetRgb = mix(float3(0.92, 0.95, 0.98), uAccent.rgb, 0.08);
    presetAlpha = (0.18 + 0.05 * fineNoise) * intens;
  } else if (preset >= 3.5 && preset < 4.5) {
    // smoke: deep cinema charcoal veil
    presetRgb = mix(float3(0.02, 0.03, 0.05), uAccent.rgb, 0.06);
    presetAlpha = 0.24 * intens;
  } else if (preset >= 4.5) {
    // prism (Liquid Glass): flowing organic refraction caustics + RGB dispersion edge rim
    float edgeDist = min(min(nrmUv.x, 1.0 - nrmUv.x), min(nrmUv.y, 1.0 - nrmUv.y));
    float rim = exp(-edgeDist * 22.0);
    float3 spectrum = float3(
      exp(-abs(edgeDist - 0.010) * 80.0),
      exp(-abs(edgeDist - 0.005) * 80.0),
      exp(-abs(edgeDist) * 80.0)
    );
    float flowWave = noise(uv * 1.4 + float2(t * 0.12, -t * 0.09));
    float flowSheen = smoothstep(0.58, 0.92, flowWave) * 0.12 * intens;
    float tiltBand = smoothstep(0.75, 1.0, dot(float3(nrmUv * 2.0 - 1.0, 0.5), lightDir)) * 0.10;
    presetRgb = spectrum * 0.90 + uAccent.rgb * 0.42 + float3(flowSheen + tiltBand);
    presetAlpha = clamp(rim * (0.34 * intens + 0.10) + flowSheen * 0.65 + tiltBand * 0.45, 0.0, 0.46);
  }

  float3 lightGlow = mix(uAccent.rgb, float3(1.0), 0.55) * (spec + glint * (0.42 + 0.38 * intens));
  float outAlpha = clamp(presetAlpha + matAlpha + (spec + glint * 0.45) * 0.30, 0.0, 0.48);
  float3 rgb = presetRgb * presetAlpha + matTint * matAlpha + lightGlow * (spec + glint * 0.50);
  float3 premul = clamp(rgb, float3(0.0), float3(outAlpha));
  return half4(premul, outAlpha);
}
"""

    private const val LENS_AGSL = """
uniform float2 uSize;
uniform float2 uOffset;
uniform float uDensity;
uniform float uTime;
uniform float4 uLight;
uniform float4 uTint;
uniform float4 uAccent;
uniform float4 uParams; // x: preset (1 clear..5 prism), y: material, z: intensity, w: radiusPx

float2 hash2(float2 p) {
  p = float2(dot(p, float2(127.1, 311.7)), dot(p, float2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

float noise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash2(i).x, hash2(i + float2(1.0, 0.0)).x, u.x),
    mix(hash2(i + float2(0.0, 1.0)).x, hash2(i + float2(1.0, 1.0)).x, u.x),
    u.y
  );
}

float sdRoundedBox(float2 p, float2 b, float r) {
  float2 q = abs(p) - b + float2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

half4 main(float2 frag) {
  float2 halfSize = max(uSize * 0.5, float2(1.0));
  float2 center = frag - halfSize;
  float r = clamp(uParams.w, 1.0, min(halfSize.x, halfSize.y));
  float sdf = sdRoundedBox(center, halfSize, r);
  float inside = -sdf;
  if (inside < -1.0) return half4(0.0);

  float preset = uParams.x;
  float mat = uParams.y;
  float intens = clamp(uParams.z, 0.0, 1.0);
  float bw = max(12.0 * uDensity, min(uSize.x, uSize.y) * 0.28);
  float prox = exp(-max(inside, 0.0) / bw);
  float p2 = prox * prox;

  // Compute analytic gradient of the rounded-box SDF as surface edge normal (guarded against 0-length)
  float2 eps = float2(1.0, 0.0);
  float2 grad = float2(
    sdRoundedBox(center + eps.xy, halfSize, r) - sdRoundedBox(center - eps.xy, halfSize, r),
    sdRoundedBox(center + eps.yx, halfSize, r) - sdRoundedBox(center - eps.yx, halfSize, r)
  );
  float gLen = length(grad);
  float2 nrm = gLen > 0.0001 ? grad / gLen : float2(0.0, -1.0);

  float2 lightRaw = float2(uLight.x, uLight.y);
  float lLen = length(lightRaw);
  float2 light2 = lLen > 0.0001 ? lightRaw / lLen : float2(-0.6, -0.8);
  float lit = max(dot(-nrm, light2), 0.0);
  float shade = max(dot(nrm, light2), 0.0);

  // ElementalUI lens material signatures (all 5 materials reflected on dock + preview lens)
  float2 uv = (frag + uOffset) / max(uDensity * 120.0, 1.0);
  float3 matTint = float3(0.0);
  float matGlow = 0.0;
  float matMix = 0.0;
  if (mat > 0.5 && mat < 1.5) {
    // water caustics
    float w = noise(uv * 2.2 + float2(uTime * 0.22, -uTime * 0.14));
    matGlow = smoothstep(0.62, 0.96, w) * 0.22 * intens;
    matTint = mix(float3(0.45, 0.78, 0.96), uAccent.rgb, 0.45);
    matMix = 0.22 * intens;
  } else if (mat >= 1.5 && mat < 2.5) {
    // quartz crystalline facets
    float2 q = uv * 3.0;
    float2 cell = floor(q);
    float2 f = fract(q);
    float d = length((hash2(cell) - f));
    float2 tilt = hash2(cell * 1.7) * 2.0 - 1.0;
    matGlow = max(dot(normalize(tilt + 0.01), light2), 0.0) * (1.0 - smoothstep(0.25, 0.75, d)) * 0.26 * intens;
    matTint = mix(float3(0.90, 0.94, 1.0), uAccent.rgb, 0.35);
    matMix = 0.20 * intens;
  } else if (mat >= 2.5 && mat < 3.5) {
    // slate cleavage bands
    float band = noise(float2(uv.x * 1.8, uv.y * 14.0));
    matGlow = (band - 0.5) * 0.18 * intens;
    matTint = mix(float3(0.20, 0.25, 0.32), uAccent.rgb, 0.28);
    matMix = 0.28 * intens;
  } else if (mat >= 3.5 && mat < 4.5) {
    // vesicular basalt
    float pit = smoothstep(0.60, 0.86, noise(uv * 9.0));
    matGlow = pit * 0.16 * intens;
    matTint = float3(0.08, 0.09, 0.11);
    matMix = 0.32 * intens;
  } else if (mat >= 4.5) {
    // porous limestone
    float pores = noise(uv * 12.0) * 0.65 + noise(uv * 24.0) * 0.35;
    matGlow = smoothstep(0.64, 0.94, pores) * 0.16 * intens;
    matTint = mix(float3(0.80, 0.75, 0.66), uAccent.rgb, 0.25);
    matMix = 0.26 * intens;
  }

  // Chromatic aberration edge fringe (strongest in prism / Liquid Glass, subtle elsewhere)
  float caGain = (preset >= 4.5) ? 0.95 : ((preset >= 1.5 && preset < 3.5) ? 0.18 : 0.08);
  float fringeShift = caGain * 0.25 * bw;
  float fr = exp(-max(inside - fringeShift, 0.0) / bw);
  float fb = exp(-max(inside + fringeShift, 0.0) / bw);
  float3 fresnelRgb = float3(fr * fr, p2, fb * fb) * (0.28 + 0.32 * intens);

  // Sharp hairline edge + specular highlight + subtle bottom bevel (avoid pow(0, y) on Adreno)
  float hairline = exp(-max(inside, 0.0) / max(1.35 * uDensity, 1.0)) * (0.36 + 0.24 * lit);
  float l2 = lit * lit;
  float spec = ((l2 * l2 * lit) * p2 * (0.44 + 0.36 * intens)) + max(matGlow, 0.0) * (0.45 + 0.55 * p2);
  float grain = (hash2((frag + uOffset) * 0.5).x - 0.5) * ((preset >= 1.5 && preset < 3.5) ? 0.055 : 0.018);

  float3 tintRgb = mix(uTint.rgb, matTint, matMix);
  float bodyAlpha = 0.24 + 0.24 * intens;
  if (preset >= 2.5 && preset < 3.5) {
    // milk / Blurry
    tintRgb = mix(tintRgb, float3(0.95, 0.96, 0.98), 0.45);
    bodyAlpha = 0.34 + 0.24 * intens;
  } else if (preset >= 3.5 && preset < 4.5) {
    // smoke
    tintRgb = mix(tintRgb, float3(0.02, 0.03, 0.04), 0.65);
    bodyAlpha = 0.44 + 0.26 * intens;
  } else if (preset >= 4.5) {
    // prism / Liquid Glass
    bodyAlpha = 0.18 + 0.20 * intens;
  }

  float3 edgeHighlight = mix(float3(1.0), uAccent.rgb, 0.35) * (hairline + spec);
  float3 rgb = tintRgb * bodyAlpha + fresnelRgb * mix(float3(1.0), uAccent.rgb, 0.25) + edgeHighlight + float3(grain) - float3(shade * p2 * 0.08);
  float aa = clamp(inside + 0.5, 0.0, 1.0);
  float fresnelAlpha = max(fresnelRgb.r, max(fresnelRgb.g, fresnelRgb.b)) * 0.45;
  float outAlpha = clamp((bodyAlpha + hairline * 0.65 + spec * 0.35 + fresnelAlpha) * aa, 0.0, 0.90);
  float3 premul = clamp(rgb * aa, float3(0.0), float3(outAlpha));
  return half4(premul, outAlpha);
}
"""
  }
}
