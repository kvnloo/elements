Pod::Spec.new do |s|
  s.name           = 'Z0ShareImage'
  s.version        = '1.0.0'
  s.summary        = 'Themed share cards for markdown blocks in T3 Code mobile.'
  s.description    = 'Captures a view to PNG, composes it onto the themed card, and copies images to the pasteboard.'
  s.author         = 'T3 Tools'
  s.homepage       = 'https://t3tools.com'
  s.platforms      = {
    :ios => '18.0',
  }
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }
  s.source_files = '**/*.swift'
end
