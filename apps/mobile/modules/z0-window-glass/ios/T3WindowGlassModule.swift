import CoreGraphics
import ExpoModulesCore
import Foundation
import UIKit

@ExpoModule("T3WindowGlass")
public final class T3WindowGlassModule: Module {
  private static let glassEnabledKey = "z0_window_glass_enabled"
  private static let glassBlurDpKey = "z0_window_glass_blur_dp"
  private static let desktopColorsKey = "z0_desktop_colors"
  private static let backdropPhotoUriKey = "z0_backdrop_photo_uri"
  private static let backdropFilename = "z0-backdrop.jpg"

  public func definition() -> ModuleDefinition {
    Events("onDesktopColorsChange", "onBackdropPhotoChange")

    Function("readDesktopColors") { () -> String? in
      UserDefaults.standard.string(forKey: Self.desktopColorsKey)
    }

    Function("saveDesktopColors") { (json: String) -> Bool in
      guard Self.isValidJsonObject(json) else { return false }
      UserDefaults.standard.set(json, forKey: Self.desktopColorsKey)
      self.sendEvent("onDesktopColorsChange", ["colors": json])
      return true
    }

    Function("clearDesktopColors") {
      UserDefaults.standard.removeObject(forKey: Self.desktopColorsKey)
      self.sendEvent("onDesktopColorsChange", ["colors": ""])
    }

    Function("readBackdropPhotoUri") { () -> String? in
      Self.existingBackdropPhotoUri()
    }

    Function("clearBackdropPhotoUri") {
      Self.removeBackdropPhotoFile()
      UserDefaults.standard.removeObject(forKey: Self.backdropPhotoUriKey)
      self.sendEvent("onBackdropPhotoChange", ["uri": ""])
    }

    AsyncFunction("extractWallpaperColors") { () -> String? in
      // iOS does not expose the SpringBoard wallpaper to apps.
      nil
    }

    AsyncFunction("extractColorsFromImageUri") { (uriString: String) -> String? in
      guard let image = Self.loadImage(from: uriString) else { return nil }
      if let photoUri = Self.persistBackdropPhoto(image) {
        UserDefaults.standard.set(photoUri, forKey: Self.backdropPhotoUriKey)
        self.sendEvent("onBackdropPhotoChange", ["uri": photoUri])
      }
      guard let json = Self.extractPaletteJson(from: image) else { return nil }
      UserDefaults.standard.set(json, forKey: Self.desktopColorsKey)
      self.sendEvent("onDesktopColorsChange", ["colors": json])
      return json
    }

    AsyncFunction("setGlass") { (enabled: Bool, blurDp: Double) -> [String: Any] in
      UserDefaults.standard.set(enabled, forKey: Self.glassEnabledKey)
      UserDefaults.standard.set(blurDp, forKey: Self.glassBlurDpKey)
      return [
        "blurSupported": true,
        "showsWallpaper": false,
      ]
    }

    AsyncFunction("state") { () -> [String: Any] in
      [
        "blurSupported": true,
        "showsWallpaper": false,
      ]
    }
  }

  private static func isValidJsonObject(_ raw: String) -> Bool {
    guard let data = raw.data(using: .utf8),
          let parsed = try? JSONSerialization.jsonObject(with: data),
          parsed is [String: Any] else {
      return false
    }
    return true
  }

  private static func backdropFileURL() -> URL? {
    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)
      .first?
      .appendingPathComponent(backdropFilename)
  }

  private static func existingBackdropPhotoUri() -> String? {
    guard let url = backdropFileURL(),
          FileManager.default.isReadableFile(atPath: url.path) else {
      return nil
    }
    return UserDefaults.standard.string(forKey: backdropPhotoUriKey) ?? url.absoluteString
  }

  private static func removeBackdropPhotoFile() {
    guard let url = backdropFileURL(),
          FileManager.default.fileExists(atPath: url.path) else {
      return
    }
    try? FileManager.default.removeItem(at: url)
  }

  private static func loadImage(from rawUri: String) -> UIImage? {
    if let url = URL(string: rawUri), url.isFileURL {
      return UIImage(contentsOfFile: url.path)
    }
    if rawUri.hasPrefix("/"), FileManager.default.isReadableFile(atPath: rawUri) {
      return UIImage(contentsOfFile: rawUri)
    }
    return nil
  }

  private static func persistBackdropPhoto(_ image: UIImage) -> String? {
    guard let dest = backdropFileURL() else { return nil }
    let maxEdge: CGFloat = 1440
    let longest = max(image.size.width, image.size.height)
    let scale = longest > maxEdge ? maxEdge / longest : 1
    let targetSize = CGSize(
      width: max(1, (image.size.width * scale).rounded()),
      height: max(1, (image.size.height * scale).rounded())
    )
    let renderer = UIGraphicsImageRenderer(size: targetSize)
    let scaled = renderer.image { _ in
      image.draw(in: CGRect(origin: .zero, size: targetSize))
    }
    guard let jpeg = scaled.jpegData(compressionQuality: 0.82) else { return nil }
    do {
      try jpeg.write(to: dest, options: .atomic)
      return dest.absoluteString
    } catch {
      return nil
    }
  }

  private static func extractPaletteJson(from image: UIImage) -> String? {
    let sampleDim = 96
    let bytesPerPixel = 4
    let bytesPerRow = sampleDim * bytesPerPixel
    var pixels = [UInt8](repeating: 0, count: sampleDim * sampleDim * bytesPerPixel)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
    guard let cgImage = image.cgImage,
          let ctx = CGContext(
            data: &pixels,
            width: sampleDim,
            height: sampleDim,
            bitsPerComponent: 8,
            bytesPerRow: bytesPerRow,
            space: colorSpace,
            bitmapInfo: bitmapInfo
          ) else {
      return nil
    }
    ctx.interpolationQuality = .medium
    ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: sampleDim, height: sampleDim))

    struct BucketAccumulator {
      var count = 0
      var sumR = 0
      var sumG = 0
      var sumB = 0
    }

    var buckets: [Int: BucketAccumulator] = [:]
    let totalPixels = sampleDim * sampleDim
    for idx in 0..<totalPixels {
      let offset = idx * bytesPerPixel
      let alpha = pixels[offset + 3]
      if alpha < 128 { continue }
      let red = Int(pixels[offset])
      let green = Int(pixels[offset + 1])
      let blue = Int(pixels[offset + 2])
      let key = ((red >> 3) << 10) | ((green >> 3) << 5) | (blue >> 3)
      var acc = buckets[key] ?? BucketAccumulator()
      acc.count += 1
      acc.sumR += red
      acc.sumG += green
      acc.sumB += blue
      buckets[key] = acc
    }
    if buckets.isEmpty { return nil }

    let sortedBuckets = buckets.values
      .sorted { $0.count > $1.count }
      .prefix(16)
      .map { acc -> (rgb: (Int, Int, Int), count: Int, hsl: (Double, Double, Double)) in
        let r = min(255, max(0, acc.sumR / acc.count))
        let g = min(255, max(0, acc.sumG / acc.count))
        let b = min(255, max(0, acc.sumB / acc.count))
        return (rgb: (r, g, b), count: acc.count, hsl: rgbToHsl(r: r, g: g, b: b))
      }

    guard let dominant = sortedBuckets.first else { return nil }
    let accent = sortedBuckets.prefix(10).max { lhs, rhs in
      let leftScore = lhs.hsl.1 * pow(Double(lhs.count), 0.3)
      let rightScore = rhs.hsl.1 * pow(Double(rhs.count), 0.3)
      return leftScore < rightScore
    } ?? dominant

    return buildPaletteJson(dominantHsl: dominant.hsl, accentHsl: accent.hsl)
  }

  private static func buildPaletteJson(
    dominantHsl: (Double, Double, Double),
    accentHsl: (Double, Double, Double)
  ) -> String? {
    let surface = hslToRgb(h: dominantHsl.0, s: min(dominantHsl.1, 0.34), l: 0.10)
    let surfaceVariant = hslToRgb(h: dominantHsl.0, s: min(dominantHsl.1, 0.30), l: 0.16)
    let outline = hslToRgb(h: dominantHsl.0, s: min(dominantHsl.1, 0.28), l: 0.32)
    let onSurface = hslToRgb(h: dominantHsl.0, s: min(dominantHsl.1, 0.18), l: 0.90)
    let clampedSaturation = min(max(accentHsl.1, 0.52), 0.92)
    let clampedLightness = min(max(accentHsl.2, 0.60), 0.72)
    let primary = hslToRgb(h: accentHsl.0, s: clampedSaturation, l: clampedLightness)
    let secondaryHue = (accentHsl.0 + 24.0).truncatingRemainder(dividingBy: 360.0)
    let secondarySat = min(max(accentHsl.1 * 0.85, 0.42), 0.85)
    let secondary = hslToRgb(h: secondaryHue, s: secondarySat, l: 0.66)
    let onPrimary = relativeLuminance(rgb: primary) > 0.35 ? (16, 20, 23) : (245, 246, 248)

    let payload: [String: String] = [
      "surface": hexNoHash(surface),
      "onSurface": hexNoHash(onSurface),
      "primary": hexNoHash(primary),
      "onPrimary": hexNoHash(onPrimary),
      "secondary": hexNoHash(secondary),
      "surfaceVariant": hexNoHash(surfaceVariant),
      "outline": hexNoHash(outline),
      "error": "e75e78",
      "source": "image_quantize",
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: payload),
          let text = String(data: data, encoding: .utf8) else {
      return nil
    }
    return text
  }

  private static func hexNoHash(_ rgb: (Int, Int, Int)) -> String {
    String(format: "%02x%02x%02x", rgb.0, rgb.1, rgb.2)
  }

  private static func rgbToHsl(r: Int, g: Int, b: Int) -> (Double, Double, Double) {
    let rf = Double(r) / 255.0
    let gf = Double(g) / 255.0
    let bf = Double(b) / 255.0
    let maxC = max(rf, gf, bf)
    let minC = min(rf, gf, bf)
    let delta = maxC - minC
    let lightness = (maxC + minC) * 0.5
    let saturation = delta == 0 ? 0 : delta / max(0.0001, 1.0 - abs(2.0 * lightness - 1.0))
    var hue: Double = 0
    if delta > 0 {
      if maxC == rf {
        hue = 60.0 * (((gf - bf) / delta).truncatingRemainder(dividingBy: 6.0))
      } else if maxC == gf {
        hue = 60.0 * (((bf - rf) / delta) + 2.0)
      } else {
        hue = 60.0 * (((rf - gf) / delta) + 4.0)
      }
      if hue < 0 { hue += 360.0 }
    }
    return (hue, min(1, max(0, saturation)), min(1, max(0, lightness)))
  }

  private static func hslToRgb(h: Double, s: Double, l: Double) -> (Int, Int, Int) {
    let chroma = (1.0 - abs(2.0 * l - 1.0)) * s
    let x = chroma * (1.0 - abs((h / 60.0).truncatingRemainder(dividingBy: 2.0) - 1.0))
    let m = l - chroma * 0.5
    let rp: Double
    let gp: Double
    let bp: Double
    if h < 60 {
      (rp, gp, bp) = (chroma, x, 0)
    } else if h < 120 {
      (rp, gp, bp) = (x, chroma, 0)
    } else if h < 180 {
      (rp, gp, bp) = (0, chroma, x)
    } else if h < 240 {
      (rp, gp, bp) = (0, x, chroma)
    } else if h < 300 {
      (rp, gp, bp) = (x, 0, chroma)
    } else {
      (rp, gp, bp) = (chroma, 0, x)
    }
    return (
      min(255, max(0, Int(((rp + m) * 255.0).rounded()))),
      min(255, max(0, Int(((gp + m) * 255.0).rounded()))),
      min(255, max(0, Int(((bp + m) * 255.0).rounded())))
    )
  }

  private static func relativeLuminance(rgb: (Int, Int, Int)) -> Double {
    func linearize(_ value: Int) -> Double {
      let srgb = Double(value) / 255.0
      return srgb <= 0.04045 ? srgb / 12.92 : pow((srgb + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * linearize(rgb.0) + 0.7152 * linearize(rgb.1) + 0.0722 * linearize(rgb.2)
  }
}
