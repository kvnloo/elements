import ExpoModulesCore

public class Z0InkModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Z0Ink")
    View(Z0InkView.self) {
      Events("onStroke")
    }
  }
}
