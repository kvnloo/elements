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
  private val frameCallback = object : Choreographer.FrameCallback {
    override fun doFrame(frameTimeNanos: Long) {
      if (!choreographerRunning) return
      invalidate()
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
      syncRuntimeHooks()
      invalidate()
    }
  }

  fun setMaterial(value: String) {
    if (material != value) {
      material = value
      syncRuntimeHooks()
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
    val clamped = value.toFloat().coerceIn(0f, 48f)
    if (abs(blurRadiusDp - clamped) > 0.1f) {
      blurRadiusDp = clamped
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
    if (active && kind == "lens" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      attachPreDraw()
    } else {
      detachPreDraw()
    }

    val wantsAnimation = active && !reduceMotion && !thermalThrottled && material == "water"
    if (wantsAnimation) startChoreographer() else stopChoreographer()

    val wantsSensor = active && !reduceMotion && (material == "quartz" || preset == "prism" || kind == "lens")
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

  private fun shouldCaptureLensBlur(): Boolean =
    kind == "lens" && preset != "off" && isAttachedToWindow && isShown && width > 0 && height > 0 && effectiveBlurPx() > 1f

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

    if (kind == "lens" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && canvas.isHardwareAccelerated) {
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
    private val viewLoc = IntArray(2)
    private val rootLoc = IntArray(2)
    private val scale = 0.5f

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
      }
      val halfBlur = (blurPx * scale).coerceIn(1f, 48f)
      if (abs(halfBlur - lastBlurPx) > 0.5f) {
        blurNode.setRenderEffect(
          RenderEffect.createBlurEffect(halfBlur, halfBlur, Shader.TileMode.CLAMP),
        )
        lastBlurPx = halfBlur
      }

      val hadDisplayList = blurNode.hasDisplayList()
      isCapturing = true
      try {
        target.getLocationInWindow(viewLoc)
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
    surN = normalize(float3(-hx / e * 0.18, -hy / e * 0.18, 1.0));
    rough = 0.09;
    float ridge = 1.0 - abs(2.0 * fract(h * 3.1 + t * 0.05) - 1.0);
    glint = smoothstep(0.82, 1.0, ridge) * 0.55 * noise(uv * 0.8 + t * 0.04);
    matAlpha = 0.10 * intens;
  } else if (mat >= 1.5 && mat < 2.5) {
    // 2: Quartz Voronoi facets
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
    surN = normalize(float3(tilt * 0.42, 1.0));
    rough = 0.12;
    float edge = 1.0 - smoothstep(0.0, 0.04, second - best);
    glint = edge * 0.48;
    matAlpha = 0.12 * intens;
  } else if (mat >= 2.5 && mat < 3.5) {
    // 3: Layered Slate striations
    float band = noise(float2(uv.x * 2.0, uv.y * 14.0));
    float gradY = noise(float2(uv.x * 2.0, (uv.y + 0.02) * 14.0)) - band;
    surN = normalize(float3(0.06, gradY * 1.6, 1.0));
    rough = 0.28 + 0.15 * band;
    glint = (band - 0.5) * 0.10;
    matTint = mix(float3(0.14, 0.17, 0.20), uAccent.rgb, 0.22);
    matAlpha = 0.15 * intens;
  } else if (mat >= 3.5 && mat < 4.5) {
    // 4: Vesicular Basalt
    float grain = noise(uv * 18.0);
    float pit = smoothstep(0.65, 0.85, noise(uv * 9.0));
    surN = normalize(float3((grain - 0.5) * 0.35, (pit - 0.5) * 0.35, 1.0));
    rough = 0.42;
    glint = pit * 0.14;
    matTint = float3(0.08, 0.09, 0.10);
    matAlpha = 0.16 * intens;
  } else if (mat >= 4.5) {
    // 5: Porous Limestone
    float pores = noise(uv * 12.0) * 0.6 + noise(uv * 28.0) * 0.4;
    surN = normalize(float3((pores - 0.5) * 0.25, (pores - 0.5) * 0.20, 1.0));
    rough = 0.48;
    glint = smoothstep(0.7, 0.95, pores) * 0.12;
    matTint = mix(float3(0.76, 0.72, 0.64), uAccent.rgb, 0.25);
    matAlpha = 0.13 * intens;
  }

  float ndh = max(dot(surN, halfVec), 0.0);
  float ndl = max(dot(surN, lightDir), 0.0);
  float spec = min(ggx(ndh, rough) * ndl * 0.08, 0.42);

  // Preset optical optics: micro-grain frost / pearlescent milk / smoked veil / prism border
  float fineNoise = hash2(frag * 0.45).x;
  float3 presetRgb = uTint.rgb;
  float presetAlpha = 0.0;

  if (preset > 1.5 && preset < 2.5) {
    // frost
    presetRgb = mix(uTint.rgb, float3(0.92, 0.95, 1.0), 0.14);
    presetAlpha = (0.04 + 0.06 * fineNoise) * intens;
  } else if (preset >= 2.5 && preset < 3.5) {
    // milk
    presetRgb = float3(0.94, 0.96, 0.98);
    presetAlpha = (0.09 + 0.04 * fineNoise) * intens;
  } else if (preset >= 3.5 && preset < 4.5) {
    // smoke
    presetRgb = float3(0.02, 0.03, 0.04);
    presetAlpha = 0.16 * intens;
  } else if (preset >= 4.5) {
    // prism: crisp screen-edge RGB refraction rim + tilt sheen
    float edgeDist = min(min(nrmUv.x, 1.0 - nrmUv.x), min(nrmUv.y, 1.0 - nrmUv.y));
    float rim = exp(-edgeDist * 28.0);
    float3 spectrum = float3(
      exp(-abs(edgeDist - 0.008) * 90.0),
      exp(-abs(edgeDist - 0.004) * 90.0),
      exp(-abs(edgeDist) * 90.0)
    );
    presetRgb = spectrum * 0.85 + uAccent.rgb * 0.35;
    presetAlpha = rim * (0.28 * intens + 0.08);
  }

  float3 lightGlow = mix(uAccent.rgb, float3(1.0), 0.55) * (spec + glint * (0.35 + 0.35 * intens));
  float outAlpha = clamp(presetAlpha + matAlpha + (spec + glint * 0.4) * 0.25, 0.0, 0.32);
  float3 rgb = presetRgb * presetAlpha + matTint * matAlpha + lightGlow * (spec + glint * 0.45);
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

  // Chromatic aberration edge fringe (strongest in prism, subtle in clear/frost/milk)
  float caGain = (preset >= 4.5) ? 0.90 : ((preset >= 1.5 && preset < 3.5) ? 0.16 : 0.08);
  float fringeShift = caGain * 0.25 * bw;
  float fr = exp(-max(inside - fringeShift, 0.0) / bw);
  float fb = exp(-max(inside + fringeShift, 0.0) / bw);
  float3 fresnelRgb = float3(fr * fr, p2, fb * fb) * (0.28 + 0.30 * intens);

  // Sharp hairline edge + specular highlight + subtle bottom bevel (avoid pow(0, y) on Adreno)
  float hairline = exp(-max(inside, 0.0) / max(1.35 * uDensity, 1.0)) * (0.34 + 0.22 * lit);
  float l2 = lit * lit;
  float waterWave = (uParams.y > 0.5 && uParams.y < 1.5)
    ? (0.04 * sin((frag.x + uOffset.x) * 0.03 + uTime * 2.2) * cos((frag.y + uOffset.y) * 0.03 - uTime * 1.7))
    : 0.0;
  float spec = ((l2 * l2 * lit) * p2 * (0.42 + 0.35 * intens)) + max(waterWave, 0.0) * p2;
  float grain = (hash2((frag + uOffset) * 0.5).x - 0.5) * ((preset >= 1.5 && preset < 3.5) ? 0.045 : 0.015);

  float3 tintRgb = uTint.rgb;
  float bodyAlpha = 0.24 + 0.24 * intens;
  if (preset >= 2.5 && preset < 3.5) {
    // milk
    tintRgb = mix(uTint.rgb, float3(0.95, 0.96, 0.98), 0.45);
    bodyAlpha = 0.34 + 0.24 * intens;
  } else if (preset >= 3.5 && preset < 4.5) {
    // smoke
    tintRgb = mix(uTint.rgb, float3(0.02, 0.03, 0.04), 0.65);
    bodyAlpha = 0.44 + 0.26 * intens;
  } else if (preset >= 4.5) {
    // prism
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
