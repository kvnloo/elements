package expo.modules.z0shareimage

import android.graphics.Bitmap
import kotlin.math.abs
import kotlin.math.min

/** Mario Klingemann's stack blur: a box-blur pass per axis that weights pixels like a tent. */
internal object StackBlur {
  fun blur(bitmap: Bitmap, radius: Int) {
    if (radius < 1) return
    val w = bitmap.width
    val h = bitmap.height
    val pixels = IntArray(w * h)
    bitmap.getPixels(pixels, 0, w, 0, 0, w, h)
    pass(pixels, w, h, radius, horizontal = true)
    pass(pixels, w, h, radius, horizontal = false)
    bitmap.setPixels(pixels, 0, w, 0, 0, w, h)
  }

  private fun pass(pixels: IntArray, w: Int, h: Int, radius: Int, horizontal: Boolean) {
    val lines = if (horizontal) h else w
    val length = if (horizontal) w else h
    val div = radius * 2 + 1
    val weight = (radius + 1) * (radius + 1)
    val stack = IntArray(div)
    val line = IntArray(length)
    for (l in 0 until lines) {
      fun index(i: Int) = if (horizontal) l * w + i else i * w + l
      for (i in 0 until length) line[i] = pixels[index(i)]
      for (channel in 0 until 4) {
        val shift = channel * 8
        var sum = 0
        var inSum = 0
        var outSum = 0
        for (k in -radius..radius) {
          val v = (line[min(length - 1, maxOf(0, k))] ushr shift) and 0xFF
          stack[k + radius] = v
          val rbs = radius + 1 - abs(k)
          sum += v * rbs
          if (k > 0) inSum += v else outSum += v
        }
        var pointer = radius
        val out = IntArray(length)
        for (i in 0 until length) {
          out[i] = sum / weight
          sum -= outSum
          val start = (pointer - radius + div) % div
          outSum -= stack[start]
          val v = (line[min(length - 1, i + radius + 1)] ushr shift) and 0xFF
          stack[start] = v
          inSum += v
          sum += inSum
          pointer = (pointer + 1) % div
          val mid = stack[pointer]
          outSum += mid
          inSum -= mid
        }
        for (i in 0 until length) {
          val mask = (0xFF shl shift).inv()
          line[i] = (line[i] and mask) or (out[i] shl shift)
        }
      }
      for (i in 0 until length) pixels[index(i)] = line[i]
    }
  }
}
