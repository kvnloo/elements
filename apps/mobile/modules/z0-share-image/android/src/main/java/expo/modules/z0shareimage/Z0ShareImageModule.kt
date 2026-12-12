package expo.modules.z0shareimage

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.net.Uri
import android.view.View
import androidx.core.content.FileProvider
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Longest side of any image this module writes, in pixels. */
private const val MAX_PIXELS = 4096f

class ThemedCardOptions : Record {
  @Field val blockPngUri: String = ""
  @Field val backdropPhotoUri: String? = null
  @Field val blurDp: Double = 0.0
  @Field val backdropTintColor: String? = null
  @Field val fallbackBackgroundColor: String = "#000000"
  @Field val cardSurfaceColor: String = "#000000"
  @Field val cardBorderColor: String = "#00000000"
  @Field val paddingPx: Double = 0.0
  @Field val cardPaddingPx: Double = 0.0
  @Field val cornerRadiusPx: Double = 0.0
  @Field val scale: Double = 1.0
}

class CaptureOptions : Record {
  @Field val maxWidthPx: Double? = null
}

private fun fileOf(uri: String): File = File(if (uri.startsWith("file:")) Uri.parse(uri).path ?: uri else uri)

/** `#RRGGBB` or `#RRGGBBAA`, the form `buildThemedShareCardSpec` sends, as ARGB; anything else is clear. */
internal fun hexColor(value: String): Int {
  val hex = value.removePrefix("#")
  if (hex.length != 6 && hex.length != 8) return 0
  val rgba = hex.toLongOrNull(16) ?: return 0
  val full = if (hex.length == 6) (rgba shl 8) or 0xFF else rgba
  return (((full and 0xFF) shl 24) or (full ushr 8)).toInt()
}

private fun shareDirectory(context: Context): File = File(context.cacheDir, "z0-share-image").apply { mkdirs() }

private fun writePng(context: Context, bitmap: Bitmap): Map<String, Any> {
  val file = File(shareDirectory(context), "${UUID.randomUUID()}.png")
  FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
  val result = mapOf("uri" to file.toURI().toString(), "width" to bitmap.width.toDouble(), "height" to bitmap.height.toDouble())
  bitmap.recycle()
  return result
}

class Z0ShareImageModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: error("The app is not active.")

  override fun definition() = ModuleDefinition {
    Name("Z0ShareImage")

    // The clipboard takes a content URI, so the image is first copied where the app's
    // FileProvider serves it.
    AsyncFunction("copyImageToClipboard") { fileUri: String ->
      val source = fileOf(fileUri)
      require(source.isFile) { "The image is no longer available." }
      val file = File(shareDirectory(context), "clipboard-${UUID.randomUUID()}.png")
      source.copyTo(file, overwrite = true)
      val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", file)
      val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      clipboard.setPrimaryClip(ClipData.newUri(context.contentResolver, "Image", uri))
    }.runOnQueue(Queues.MAIN)

    // Draws the view at its own size, so content its parent clips or scrolls away is included.
    AsyncFunction("captureViewToPng") { viewTag: Int, options: CaptureOptions ->
      val view = appContext.findView<View>(viewTag) ?: error("The view is no longer on screen.")
      require(view.width > 0 && view.height > 0) { "The view has no size." }
      var scale = min(1f, MAX_PIXELS / max(view.width, view.height))
      options.maxWidthPx?.takeIf { it > 0 }?.let { scale = min(scale, it.toFloat() / view.width) }
      val bitmap =
        Bitmap.createBitmap(
          max(1, (view.width * scale).roundToInt()),
          max(1, (view.height * scale).roundToInt()),
          Bitmap.Config.ARGB_8888,
        )
      Canvas(bitmap).apply {
        scale(scale, scale)
        translate(-view.scrollX.toFloat(), -view.scrollY.toFloat())
        view.draw(this)
      }
      writePng(context, bitmap)
    }.runOnQueue(Queues.MAIN)

    // Layers, back to front: the photo (aspect fill, blurred) or the fallback fill, the glass
    // tint, the rounded card with its hairline, then the block. Nothing else is drawn.
    AsyncFunction("composeThemedCardPng") { options: ThemedCardOptions ->
      val block = BitmapFactory.decodeFile(fileOf(options.blockPngUri).path) ?: error("The block image is no longer available.")
      val inset = (options.paddingPx + options.cardPaddingPx).toFloat()
      val fullWidth = block.width + inset * 2
      val fullHeight = block.height + inset * 2
      val fit = min(1f, MAX_PIXELS / max(fullWidth, fullHeight))
      val output =
        Bitmap.createBitmap(
          max(1, (fullWidth * fit).roundToInt()),
          max(1, (fullHeight * fit).roundToInt()),
          Bitmap.Config.ARGB_8888,
        )
      val canvas = Canvas(output)
      canvas.scale(fit, fit)
      val full = RectF(0f, 0f, fullWidth, fullHeight)
      val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
      canvas.drawColor(hexColor(options.fallbackBackgroundColor))
      options.backdropPhotoUri?.let { BitmapFactory.decodeFile(fileOf(it).path) }?.let { photo ->
        drawBlurredAspectFill(canvas, photo, full, (options.blurDp * options.scale).toFloat(), paint)
      }
      options.backdropTintColor?.let { canvas.drawColor(hexColor(it)) }
      val padding = options.paddingPx.toFloat()
      val card = RectF(padding, padding, fullWidth - padding, fullHeight - padding)
      val radius = options.cornerRadiusPx.toFloat()
      paint.style = Paint.Style.FILL
      paint.color = hexColor(options.cardSurfaceColor)
      canvas.drawRoundRect(card, radius, radius, paint)
      canvas.save()
      canvas.clipPath(android.graphics.Path().apply { addRoundRect(card, radius, radius, android.graphics.Path.Direction.CW) })
      canvas.drawBitmap(block, inset, inset, paint)
      canvas.restore()
      block.recycle()
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = 1f
      paint.color = hexColor(options.cardBorderColor)
      val border = RectF(card.left + 0.5f, card.top + 0.5f, card.right - 0.5f, card.bottom - 0.5f)
      canvas.drawRoundRect(border, max(0f, radius - 0.5f), max(0f, radius - 0.5f), paint)
      writePng(context, output)
    }
  }
}

/**
 * Draws [photo] to fill [target] (cropping the overflow) and blurs it by [radiusPx]. The blur
 * runs on a copy scaled down by the radius, which keeps the stack blur cheap and gives the same
 * look once it is scaled back up.
 */
private fun drawBlurredAspectFill(
  canvas: Canvas,
  photo: Bitmap,
  target: RectF,
  radiusPx: Float,
  paint: Paint,
) {
  val fill = max(target.width() / photo.width, target.height() / photo.height)
  val cropWidth = target.width() / fill
  val cropHeight = target.height() / fill
  val left = ((photo.width - cropWidth) / 2).roundToInt()
  val top = ((photo.height - cropHeight) / 2).roundToInt()
  val crop = Rect(left, top, left + cropWidth.roundToInt(), top + cropHeight.roundToInt())
  if (radiusPx < 1f) {
    canvas.drawBitmap(photo, crop, target, paint)
    photo.recycle()
    return
  }
  val downscale = max(1f, radiusPx / 8f)
  val small =
    Bitmap.createBitmap(
      max(1, (target.width() / downscale).roundToInt()),
      max(1, (target.height() / downscale).roundToInt()),
      Bitmap.Config.ARGB_8888,
    )
  Canvas(small).drawBitmap(photo, crop, Rect(0, 0, small.width, small.height), paint)
  photo.recycle()
  StackBlur.blur(small, max(1, (radiusPx / downscale).roundToInt()))
  canvas.drawBitmap(small, null, target, paint)
  small.recycle()
}
