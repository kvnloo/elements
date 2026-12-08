package expo.modules.z0windowglass

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RuntimeShader
import android.os.Build
import androidx.annotation.RequiresApi

/** Binds Z0LiquidGlassView state to the AGSL backdrop / lens runtime shaders. */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal class AgslHelper {
  private val backdropShader = runCatching { RuntimeShader(Z0GlassShaders.BACKDROP_AGSL) }.getOrNull()
  private val lensShader = runCatching { RuntimeShader(Z0GlassShaders.LENS_AGSL) }.getOrNull()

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
