import ExpoModulesCore
import UIKit

/// Pencil-only ink layer; finger touches pass through to the RN gesture handlers.
final class Z0InkView: ExpoView {
  let onStroke = EventDispatcher()
  private let shape = CAShapeLayer()
  private var points: [CGPoint] = []
  private var highlighter = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    shape.fillColor = nil
    shape.lineCap = .round
    shape.lineJoin = .round
    layer.addSublayer(shape)
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    // Touch-through: only claim the hit when the pencil is the active touch.
    let pencil = event?.allTouches?.contains { $0.type == .pencil } ?? false
    return pencil ? self : nil
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    guard let t = touches.first(where: { $0.type == .pencil }) else { return }
    // Pencil Pro squeeze/barrel is not exposed per-touch; highlight is a wide low-force stroke.
    highlighter = t.force > 0 && t.force < 0.15 && t.altitudeAngle < 0.5
    points = [t.location(in: self)]
    shape.strokeColor = (highlighter ? UIColor.yellow.withAlphaComponent(0.45) : UIColor.cyan).cgColor
    shape.lineWidth = highlighter ? 22 : 4
    redraw()
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
    guard let t = touches.first(where: { $0.type == .pencil }) else { return }
    for c in event?.coalescedTouches(for: t) ?? [t] { points.append(c.location(in: self)) }
    redraw()
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    guard touches.contains(where: { $0.type == .pencil }), !points.isEmpty else { return }
    let win = convert(CGPoint.zero, to: nil)
    onStroke([
      "brush": highlighter ? "highlighter" : "pen",
      "points": points.map { ["x": Double($0.x + win.x), "y": Double($0.y + win.y)] },
    ])
    points = []
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { [weak self] in self?.shape.path = nil }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
    points = []
    shape.path = nil
  }

  private func redraw() {
    let path = UIBezierPath()
    for (i, p) in points.enumerated() { i == 0 ? path.move(to: p) : path.addLine(to: p) }
    shape.path = path.cgPath
  }
}
