Pod::Spec.new do |s|
  s.name           = 'Z0WindowGlass'
  s.version        = '1.0.0'
  s.summary        = 'iOS window glass preferences, photo backdrop, and Pywal palette extraction for T3 Code mobile.'
  s.description    = 'Supports Liquid Glass preferences, Pywal palette storage, and image palette quantization on iOS.'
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
