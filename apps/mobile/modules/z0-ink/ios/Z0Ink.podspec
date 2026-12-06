Pod::Spec.new do |s|
  s.name           = 'Z0Ink'
  s.version        = '1.0.0'
  s.summary        = 'Apple Pencil ink layer for z0code ink gestures.'
  s.description    = 'Pencil-only stroke capture reporting points to the shared classifier.'
  s.author         = 'T3 Tools'
  s.homepage       = 'https://t3tools.com'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
