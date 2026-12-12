import CoreImage
import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

/// Longest side of any image this module writes, in pixels.
private let maxPixels: CGFloat = 4096

struct ThemedCardOptions: Record {
  @Field var blockPngUri: URL
  @Field var backdropPhotoUri: URL?
  @Field var blurDp: Double = 0
  @Field var backdropTintColor: String?
  @Field var fallbackBackgroundColor: String = "#000000"
  @Field var cardSurfaceColor: String = "#000000"
  @Field var cardBorderColor: String = "#00000000"
  @Field var paddingPx: Double = 0
  @Field var cardPaddingPx: Double = 0
  @Field var cornerRadiusPx: Double = 0
  @Field var scale: Double = 1
}

struct CaptureOptions: Record {
  @Field var maxWidthPx: Double?
}

/// `#RRGGBB` or `#RRGGBBAA`, the form `buildThemedShareCardSpec` sends; anything else is clear.
private func hexColor(_ value: String) -> UIColor {
  let hex = value.hasPrefix("#") ? String(value.dropFirst()) : value
  guard hex.count == 6 || hex.count == 8, let raw = UInt64(hex, radix: 16) else { return .clear }
  let rgba = hex.count == 6 ? (raw << 8) | 0xFF : raw
  return UIColor(
    red: CGFloat((rgba >> 24) & 0xFF) / 255,
    green: CGFloat((rgba >> 16) & 0xFF) / 255,
    blue: CGFloat((rgba >> 8) & 0xFF) / 255,
    alpha: CGFloat(rgba & 0xFF) / 255
  )
}

private func shareImageError(_ message: String) -> NSError {
  NSError(domain: "Z0ShareImage", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
}

/// Writes PNG data to the cache and returns the file's URL.
private func writePng(_ image: UIImage) throws -> URL {
  guard let data = image.pngData() else { throw shareImageError("The image could not be encoded.") }
  let directory = FileManager.default.temporaryDirectory.appendingPathComponent("z0-share-image", isDirectory: true)
  try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
  let url = directory.appendingPathComponent("\(UUID().uuidString).png")
  try data.write(to: url, options: .atomic)
  return url
}

private func describe(_ url: URL, _ image: UIImage) -> [String: Any] {
  ["uri": url.absoluteString, "width": image.size.width * image.scale, "height": image.size.height * image.scale]
}

/// Draws `image` to fill `rect`, cropping the overflow (aspect fill).
private func drawAspectFill(_ image: UIImage, in rect: CGRect) {
  guard image.size.width > 0, image.size.height > 0 else { return }
  let scale = max(rect.width / image.size.width, rect.height / image.size.height)
  let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
  image.draw(in: CGRect(x: rect.midX - size.width / 2, y: rect.midY - size.height / 2, width: size.width, height: size.height))
}

/// The photo blurred with CIGaussianBlur at `radius` pixels, clamped so the edges stay opaque.
private func blurred(_ image: UIImage, radius: CGFloat) -> UIImage {
  guard radius > 0, let input = CIImage(image: image) else { return image }
  let filter = CIFilter(name: "CIGaussianBlur")
  filter?.setValue(input.clampedToExtent(), forKey: kCIInputImageKey)
  filter?.setValue(radius, forKey: kCIInputRadiusKey)
  guard let output = filter?.outputImage?.cropped(to: input.extent),
        let cgImage = CIContext().createCGImage(output, from: input.extent)
  else { return image }
  return UIImage(cgImage: cgImage, scale: image.scale, orientation: image.imageOrientation)
}

public class Z0ShareImageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Z0ShareImage")

    AsyncFunction("copyImageToClipboard") { (fileUri: URL) in
      guard let data = try? Data(contentsOf: fileUri), UIImage(data: data) != nil else {
        throw shareImageError("The image is no longer available.")
      }
      UIPasteboard.general.setData(data, forPasteboardType: UTType.png.identifier)
    }.runOnQueue(.main)

    // Renders the view's layer, which draws its whole bounds even where a parent clips it or
    // it scrolls off screen.
    AsyncFunction("captureViewToPng") { (viewTag: Int, options: CaptureOptions) -> [String: Any] in
      guard let view = self.appContext?.findView(withTag: viewTag, ofType: UIView.self) else {
        throw shareImageError("The view is no longer on screen.")
      }
      let size = view.bounds.size
      guard size.width >= 1, size.height >= 1 else { throw shareImageError("The view has no size.") }
      let screenScale = view.window?.screen.scale ?? UIScreen.main.scale
      var scale = min(screenScale, maxPixels / max(size.width, size.height))
      if let maxWidth = options.maxWidthPx, maxWidth > 0 { scale = min(scale, maxWidth / size.width) }
      let format = UIGraphicsImageRendererFormat()
      format.scale = scale
      format.opaque = false
      let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
        view.layer.render(in: context.cgContext)
      }
      return describe(try writePng(image), image)
    }.runOnQueue(.main)

    // Layers, back to front: the photo (aspect fill, blurred) or the fallback fill, the glass
    // tint, the rounded card with its hairline, then the block. Nothing else is drawn.
    AsyncFunction("composeThemedCardPng") { (options: ThemedCardOptions) -> [String: Any] in
      guard let block = UIImage(contentsOfFile: options.blockPngUri.path) else {
        throw shareImageError("The block image is no longer available.")
      }
      let blockSize = CGSize(width: block.size.width * block.scale, height: block.size.height * block.scale)
      let inset = CGFloat(options.paddingPx + options.cardPaddingPx)
      var canvas = CGSize(width: blockSize.width + inset * 2, height: blockSize.height + inset * 2)
      let fit = min(1, maxPixels / max(canvas.width, canvas.height))
      canvas = CGSize(width: canvas.width * fit, height: canvas.height * fit)
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      format.opaque = true
      let image = UIGraphicsImageRenderer(size: canvas, format: format).image { context in
        let cg = context.cgContext
        cg.scaleBy(x: fit, y: fit)
        let full = CGRect(x: 0, y: 0, width: blockSize.width + inset * 2, height: blockSize.height + inset * 2)
        hexColor(options.fallbackBackgroundColor).setFill()
        cg.fill(full)
        if let photoUri = options.backdropPhotoUri, let photo = UIImage(contentsOfFile: photoUri.path) {
          drawAspectFill(blurred(photo, radius: CGFloat(options.blurDp * options.scale)), in: full)
        }
        if let tint = options.backdropTintColor {
          hexColor(tint).setFill()
          cg.fill(full)
        }
        let padding = CGFloat(options.paddingPx)
        let card = full.insetBy(dx: padding, dy: padding)
        let radius = CGFloat(options.cornerRadiusPx)
        let cardPath = UIBezierPath(roundedRect: card, cornerRadius: radius)
        hexColor(options.cardSurfaceColor).setFill()
        cardPath.fill()
        cg.saveGState()
        cardPath.addClip()
        block.draw(in: CGRect(x: inset, y: inset, width: blockSize.width, height: blockSize.height))
        cg.restoreGState()
        let border = UIBezierPath(roundedRect: card.insetBy(dx: 0.5, dy: 0.5), cornerRadius: max(0, radius - 0.5))
        border.lineWidth = 1
        hexColor(options.cardBorderColor).setStroke()
        border.stroke()
      }
      return describe(try writePng(image), image)
    }
  }
}
