package expo.modules.z0windowglass

import android.app.WallpaperColors
import android.app.WallpaperManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/**
 * Extracts Pywal-style dark/vibrant color roles from system wallpapers or user-picked images.
 *
 * Rejects pure-black/near-black seeds returned by live wallpapers such as Wallpaper Engine so callers
 * know to fall back to user presets, picked frames, or desktop broadcast colors.
 */
object PywalExtractor {
  fun extractWallpaperColorsJson(context: Context): String? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1) return null
    val manager = runCatching { WallpaperManager.getInstance(context) }.getOrNull() ?: return null
    val colors: WallpaperColors =
      runCatching { manager.getWallpaperColors(WallpaperManager.FLAG_SYSTEM) }.getOrNull()
        ?: return null
    val raw = buildList {
      add(colors.primaryColor.toArgb())
      colors.secondaryColor?.toArgb()?.let(::add)
      colors.tertiaryColor?.toArgb()?.let(::add)
    }
    if (raw.all(::isDegenerateBlack)) return null
    val dominant = raw.firstOrNull { !isDegenerateBlack(it) } ?: return null
    val accent = raw.drop(1).firstOrNull { !isDegenerateBlack(it) } ?: dominant
    return buildPaletteJson(dominant, accent, "wallpaper_manager")
  }

  /**
   * The WallpaperColors palette (when usable) plus what the OS actually returned. A live
   * wallpaper's static colours are stale (e.g. Wallpaper Engine), so JS needs to know one is active.
   */
  fun peekWallpaperJson(context: Context): String {
    val manager = runCatching { WallpaperManager.getInstance(context) }.getOrNull()
    val component =
      manager?.let { runCatching { it.wallpaperInfo?.component?.flattenToShortString() }.getOrNull() }
    val raw = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1 && manager != null) {
      runCatching { manager.getWallpaperColors(WallpaperManager.FLAG_SYSTEM) }.getOrNull()?.let {
        listOfNotNull(it.primaryColor.toArgb(), it.secondaryColor?.toArgb(), it.tertiaryColor?.toArgb())
      }
    } else {
      null
    }
    val status = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1 -> "unsupported"
      raw == null -> "none"
      raw.all(::isDegenerateBlack) -> "degenerate"
      else -> "ok"
    }
    val palette = if (status == "ok") extractWallpaperColorsJson(context) else null
    val json = palette?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject()
    return json.apply {
      put("isLiveWallpaper", component != null)
      put("wallpaperComponent", component ?: JSONObject.NULL)
      put("wallpaperStatus", status)
      put("wallpaperRaw", JSONArray(raw.orEmpty().map(::hexNoHash)))
    }.toString()
  }

  fun extractColorsFromImageUri(context: Context, uriString: String): String? {
    val uri = runCatching { Uri.parse(uriString) }.getOrNull() ?: return null
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    context.contentResolver.openInputStream(uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, bounds)
    }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

    var sample = 1
    while (max(bounds.outWidth, bounds.outHeight) / sample > 256) {
      sample *= 2
    }
    val decodeOpts = BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val decoded = context.contentResolver.openInputStream(uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, decodeOpts)
    } ?: return null

    val thumb = if (decoded.width > 96 || decoded.height > 96) {
      Bitmap.createScaledBitmap(decoded, 96, 96, true).also {
        if (it !== decoded) decoded.recycle()
      }
    } else {
      decoded
    }

    return try {
      extractFromBitmap(thumb)
    } finally {
      if (!thumb.isRecycled) thumb.recycle()
    }
  }

  private fun extractFromBitmap(bitmap: Bitmap): String? {
    val width = bitmap.width
    val height = bitmap.height
    val pixels = IntArray(width * height)
    bitmap.getPixels(pixels, 0, width, 0, 0, width, height)

    val counts = HashMap<Int, Int>(512)
    val sumR = HashMap<Int, Long>(512)
    val sumG = HashMap<Int, Long>(512)
    val sumB = HashMap<Int, Long>(512)

    for (c in pixels) {
      if (Color.alpha(c) < 128) continue
      val r = Color.red(c)
      val g = Color.green(c)
      val b = Color.blue(c)
      val key = ((r shr 3) shl 10) or ((g shr 3) shl 5) or (b shr 3)
      counts[key] = (counts[key] ?: 0) + 1
      sumR[key] = (sumR[key] ?: 0L) + r
      sumG[key] = (sumG[key] ?: 0L) + g
      sumB[key] = (sumB[key] ?: 0L) + b
    }
    if (counts.isEmpty()) return null

    data class Bucket(val color: Int, val count: Int, val hsl: FloatArray)

    val sorted = counts.entries
      .sortedByDescending { it.value }
      .take(16)
      .map { entry ->
        val count = entry.value
        val r = (sumR[entry.key]!! / count).toInt().coerceIn(0, 255)
        val g = (sumG[entry.key]!! / count).toInt().coerceIn(0, 255)
        val b = (sumB[entry.key]!! / count).toInt().coerceIn(0, 255)
        val argb = Color.rgb(r, g, b)
        val hsl = FloatArray(3)
        rgbToHsl(r, g, b, hsl)
        Bucket(argb, count, hsl)
      }

    val dominant = sorted.first()
    val accent = sorted.take(10).maxByOrNull { bucket ->
      bucket.hsl[1] * bucket.count.toDouble().pow(0.3).toFloat()
    } ?: dominant

    return buildPaletteJson(dominant.color, accent.color, "image_quantize")
  }

  internal fun buildPaletteJson(dominantArgb: Int, accentArgb: Int, source: String): String {
    val baseHsl = FloatArray(3)
    rgbToHsl(Color.red(dominantArgb), Color.green(dominantArgb), Color.blue(dominantArgb), baseHsl)

    val accHsl = FloatArray(3)
    rgbToHsl(Color.red(accentArgb), Color.green(accentArgb), Color.blue(accentArgb), accHsl)

    val surface = hslToColor(baseHsl[0], min(baseHsl[1], 0.34f), 0.10f)
    val surfaceVariant = hslToColor(baseHsl[0], min(baseHsl[1], 0.30f), 0.16f)
    val outline = hslToColor(baseHsl[0], min(baseHsl[1], 0.28f), 0.32f)
    val onSurface = hslToColor(baseHsl[0], min(baseHsl[1], 0.18f), 0.90f)
    // Neutral (grey) accents stay grey: hue 0 at 52% saturation would invent red. Decided on
    // chroma/saturation, never on luminance, so dark seeds like #1a1a2e keep their hue.
    val neutralAccent = isNeutral(accentArgb, accHsl[1])
    val accentSat = if (neutralAccent) 0f else max(accHsl[1], 0.52f).coerceAtMost(0.92f)
    val secondarySat = if (neutralAccent) 0f else max(accHsl[1] * 0.85f, 0.42f).coerceAtMost(0.85f)
    val primary = hslToColor(accHsl[0], accentSat, accHsl[2].coerceIn(0.60f, 0.72f))
    val secondary = hslToColor((accHsl[0] + 24f) % 360f, secondarySat, 0.66f)
    val onPrimary = if (relativeLuminance(primary) > 0.35) Color.rgb(16, 20, 23) else Color.rgb(245, 246, 248)

    return JSONObject().apply {
      put("surface", hexNoHash(surface))
      put("onSurface", hexNoHash(onSurface))
      put("primary", hexNoHash(primary))
      put("onPrimary", hexNoHash(onPrimary))
      put("secondary", hexNoHash(secondary))
      put("surfaceVariant", hexNoHash(surfaceVariant))
      put("outline", hexNoHash(outline))
      put("error", "e75e78")
      put("seed", hexNoHash(dominantArgb))
      put("accentSeed", hexNoHash(accentArgb))
      put("source", source)
    }.toString()
  }

  // Mirrors isNeutralSeed in wallpaperPalette.ts: chroma < 0.04 or HSL saturation < 0.08.
  private fun isNeutral(argb: Int, saturation: Float): Boolean {
    val r = Color.red(argb)
    val g = Color.green(argb)
    val b = Color.blue(argb)
    val chroma = (max(r, max(g, b)) - min(r, min(g, b))) / 255f
    return chroma < 0.04f || saturation < 0.08f
  }

  private fun isDegenerateBlack(argb: Int): Boolean {
    val r = Color.red(argb)
    val g = Color.green(argb)
    val b = Color.blue(argb)
    return max(r, max(g, b)) <= 10
  }

  private fun hexNoHash(argb: Int): String =
    String.format("%02x%02x%02x", Color.red(argb), Color.green(argb), Color.blue(argb))

  private fun rgbToHsl(r: Int, g: Int, b: Int, out: FloatArray) {
    val rf = r / 255f
    val gf = g / 255f
    val bf = b / 255f
    val maxC = max(rf, max(gf, bf))
    val minC = min(rf, min(gf, bf))
    val delta = maxC - minC
    val l = (maxC + minC) * 0.5f
    val s = if (delta == 0f) 0f else delta / (1f - kotlin.math.abs(2f * l - 1f))
    val h = when {
      delta == 0f -> 0f
      maxC == rf -> 60f * (((gf - bf) / delta) % 6f)
      maxC == gf -> 60f * (((bf - rf) / delta) + 2f)
      else -> 60f * (((rf - gf) / delta) + 4f)
    }.let { if (it < 0f) it + 360f else it }
    out[0] = h
    out[1] = s.coerceIn(0f, 1f)
    out[2] = l.coerceIn(0f, 1f)
  }

  private fun hslToColor(h: Float, s: Float, l: Float): Int {
    val c = (1f - kotlin.math.abs(2f * l - 1f)) * s
    val x = c * (1f - kotlin.math.abs((h / 60f) % 2f - 1f))
    val m = l - c * 0.5f
    val (rp, gp, bp) = when {
      h < 60f -> Triple(c, x, 0f)
      h < 120f -> Triple(x, c, 0f)
      h < 180f -> Triple(0f, c, x)
      h < 240f -> Triple(0f, x, c)
      h < 300f -> Triple(x, 0f, c)
      else -> Triple(c, 0f, x)
    }
    val r = ((rp + m) * 255f).roundToInt().coerceIn(0, 255)
    val g = ((gp + m) * 255f).roundToInt().coerceIn(0, 255)
    val b = ((bp + m) * 255f).roundToInt().coerceIn(0, 255)
    return Color.rgb(r, g, b)
  }

  private fun relativeLuminance(argb: Int): Double {
    fun lin(v: Int): Double {
      val s = v / 255.0
      return if (s <= 0.04045) s / 12.92 else ((s + 0.055) / 1.055).pow(2.4)
    }
    return 0.2126 * lin(Color.red(argb)) + 0.7152 * lin(Color.green(argb)) + 0.0722 * lin(Color.blue(argb))
  }
}
