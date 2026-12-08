package expo.modules.z0windowglass

/** AGSL sources for the Z0 liquid glass surfaces (backdrop plane + lens plane). */
internal object Z0GlassShaders {
  const val BACKDROP_AGSL = """
uniform float2 uSize;
uniform float2 uOffset;
uniform float uDensity;
uniform float uTime;
uniform float4 uLight;
uniform float4 uTint;
uniform float4 uAccent;
uniform float4 uParams; // x: preset (1 clear..5 prism), y: material (0 none, 1 water, 2 quartz, 3 slate, 4 basalt, 5 limestone), z: intensity, w: radiusPx

float2 hash2(float2 p) {
  p = float2(dot(p, float2(127.1, 311.7)), dot(p, float2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

float noise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash2(i).x, hash2(i + float2(1.0, 0.0)).x, u.x),
    mix(hash2(i + float2(0.0, 1.0)).x, hash2(i + float2(1.0, 1.0)).x, u.x),
    u.y
  );
}

float waterHeight(float2 p, float t) {
  float h = 0.0;
  h += 0.55 * noise(p * 1.1 + float2(t * 0.14, t * 0.10));
  h += 0.30 * noise(p * 2.3 - float2(t * 0.22, -t * 0.12));
  h += 0.15 * noise(p * 4.7 + float2(-t * 0.32, t * 0.26));
  return h;
}

float ggx(float ndh, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = (ndh * ndh) * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159 * d * d, 0.0005);
}

half4 main(float2 frag) {
  float2 screen = (frag + uOffset) / max(uDensity, 1.0);
  float2 uv = screen / 180.0;
  float2 nrmUv = frag / max(uSize, float2(1.0));
  float preset = uParams.x;
  float mat = uParams.y;
  float intens = clamp(uParams.z, 0.0, 1.0);
  float t = uTime;

  float3 lightDir = normalize(float3(uLight.x, uLight.y, max(uLight.z, 0.25)));
  float3 halfVec = normalize(lightDir + float3(0.0, 0.0, 1.0));
  float3 surN = float3(0.0, 0.0, 1.0);
  float rough = 0.22;
  float glint = 0.0;
  float3 matTint = uAccent.rgb;
  float matAlpha = 0.0;

  if (mat > 0.5 && mat < 1.5) {
    // 1: Water caustics (drifting ridges + liquid sheen)
    float e = 0.04;
    float h = waterHeight(uv * 1.25, t);
    float hx = waterHeight(uv * 1.25 + float2(e, 0.0), t) - h;
    float hy = waterHeight(uv * 1.25 + float2(0.0, e), t) - h;
    surN = normalize(float3(-hx / e * 0.24, -hy / e * 0.24, 1.0));
    rough = 0.08;
    float ridge = 1.0 - abs(2.0 * fract(h * 3.1 + t * 0.06) - 1.0);
    glint = smoothstep(0.76, 1.0, ridge) * 0.72 * (0.45 + 0.55 * noise(uv * 0.9 + t * 0.04));
    matTint = mix(float3(0.45, 0.78, 0.96), uAccent.rgb, 0.45);
    matAlpha = 0.17 * intens;
  } else if (mat >= 1.5 && mat < 2.5) {
    // 2: Quartz Voronoi facets (tilt-reactive crystalline glints)
    float2 qUv = uv * 2.4;
    float2 cell = floor(qUv);
    float2 f = fract(qUv);
    float best = 8.0;
    float second = 8.0;
    float2 bestId = float2(0.0);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        float2 o = float2(float(i), float(j));
        float2 p = o + hash2(cell + o);
        float d = length(p - f);
        if (d < best) {
          second = best;
          best = d;
          bestId = cell + o;
        } else if (d < second) {
          second = d;
        }
      }
    }
    float2 tilt = hash2(bestId * 1.7) * 2.0 - 1.0;
    surN = normalize(float3(tilt * 0.52, 1.0));
    rough = 0.10;
    float edge = 1.0 - smoothstep(0.0, 0.055, second - best);
    glint = edge * 0.65;
    matTint = mix(float3(0.88, 0.92, 0.98), uAccent.rgb, 0.40);
    matAlpha = 0.19 * intens;
  } else if (mat >= 2.5 && mat < 3.5) {
    // 3: Layered Slate striations
    float band = noise(float2(uv.x * 2.2, uv.y * 16.0));
    float gradY = noise(float2(uv.x * 2.2, (uv.y + 0.02) * 16.0)) - band;
    surN = normalize(float3(0.08, gradY * 1.9, 1.0));
    rough = 0.24 + 0.14 * band;
    glint = abs(band - 0.5) * 0.28;
    matTint = mix(float3(0.18, 0.22, 0.28), uAccent.rgb, 0.28);
    matAlpha = 0.24 * intens;
  } else if (mat >= 3.5 && mat < 4.5) {
    // 4: Vesicular Basalt
    float grain = noise(uv * 19.0);
    float pit = smoothstep(0.60, 0.86, noise(uv * 9.5));
    surN = normalize(float3((grain - 0.5) * 0.42, (pit - 0.5) * 0.42, 1.0));
    rough = 0.36;
    glint = pit * 0.28;
    matTint = mix(float3(0.07, 0.08, 0.10), uAccent.rgb, 0.12);
    matAlpha = 0.26 * intens;
  } else if (mat >= 4.5) {
    // 5: Porous Limestone
    float pores = noise(uv * 12.0) * 0.6 + noise(uv * 28.0) * 0.4;
    surN = normalize(float3((pores - 0.5) * 0.32, (pores - 0.5) * 0.26, 1.0));
    rough = 0.42;
    glint = smoothstep(0.66, 0.94, pores) * 0.24;
    matTint = mix(float3(0.80, 0.75, 0.66), uAccent.rgb, 0.28);
    matAlpha = 0.22 * intens;
  }

  float ndh = max(dot(surN, halfVec), 0.0);
  float ndl = max(dot(surN, lightDir), 0.0);
  float spec = min(ggx(ndh, rough) * ndl * 0.11, 0.52);

  // Preset optical optics: tinted / frost grain / blurry milk / smoke veil / liquid glass refraction
  float fineNoise = hash2(frag * 0.45).x;
  float3 presetRgb = uTint.rgb;
  float presetAlpha = 0.0;

  if (preset > 0.5 && preset < 1.5) {
    // clear (Tinted): crisp edge rim over live blurred wallpaper
    float edgeDist = min(min(nrmUv.x, 1.0 - nrmUv.x), min(nrmUv.y, 1.0 - nrmUv.y));
    float subtleRim = exp(-edgeDist * 40.0) * 0.06;
    presetRgb = mix(uTint.rgb, uAccent.rgb, 0.18);
    presetAlpha = (0.08 * intens) + subtleRim;
  } else if (preset >= 1.5 && preset < 2.5) {
    // frost: crystalline micro-grain + cool top sheen
    float topSheen = (1.0 - smoothstep(0.0, 0.35, nrmUv.y)) * 0.06;
    presetRgb = mix(uTint.rgb, float3(0.92, 0.95, 1.0), 0.22);
    presetAlpha = (0.12 + 0.08 * fineNoise) * intens + topSheen;
  } else if (preset >= 2.5 && preset < 3.5) {
    // milk (Blurry): lush pearlescent diffusion haze
    presetRgb = mix(float3(0.92, 0.95, 0.98), uAccent.rgb, 0.08);
    presetAlpha = (0.18 + 0.05 * fineNoise) * intens;
  } else if (preset >= 3.5 && preset < 4.5) {
    // smoke: deep cinema charcoal veil
    presetRgb = mix(float3(0.02, 0.03, 0.05), uAccent.rgb, 0.06);
    presetAlpha = 0.24 * intens;
  } else if (preset >= 4.5) {
    // prism (Liquid Glass): flowing organic refraction caustics + RGB dispersion edge rim
    float edgeDist = min(min(nrmUv.x, 1.0 - nrmUv.x), min(nrmUv.y, 1.0 - nrmUv.y));
    float rim = exp(-edgeDist * 22.0);
    float3 spectrum = float3(
      exp(-abs(edgeDist - 0.010) * 80.0) * 0.6,
      exp(-abs(edgeDist - 0.005) * 80.0),
      exp(-abs(edgeDist) * 80.0)
    );
    float flowWave = noise(uv * 1.4 + float2(t * 0.12, -t * 0.09));
    float flowSheen = smoothstep(0.58, 0.92, flowWave) * 0.12 * intens;
    float tiltBand = smoothstep(0.75, 1.0, dot(float3(nrmUv * 2.0 - 1.0, 0.5), lightDir)) * 0.10;
    presetRgb = spectrum * 0.30 + uAccent.rgb * 0.34 + float3(flowSheen + tiltBand);
    presetAlpha = clamp(rim * (0.34 * intens + 0.10) + flowSheen * 0.65 + tiltBand * 0.45, 0.0, 0.46);
  }

  float3 lightGlow = mix(uAccent.rgb, float3(1.0), 0.55) * (spec + glint * (0.42 + 0.38 * intens));
  float outAlpha = clamp(presetAlpha + matAlpha + (spec + glint * 0.45) * 0.30, 0.0, 0.48);
  float3 rgb = presetRgb * presetAlpha + matTint * matAlpha + lightGlow * (spec + glint * 0.50);
  float3 premul = clamp(rgb, float3(0.0), float3(outAlpha));
  return half4(premul, outAlpha);
}
"""

  const val LENS_AGSL = """
uniform float2 uSize;
uniform float2 uOffset;
uniform float uDensity;
uniform float uTime;
uniform float4 uLight;
uniform float4 uTint;
uniform float4 uAccent;
uniform float4 uParams; // x: preset (1 clear..5 prism), y: material, z: intensity, w: radiusPx

float2 hash2(float2 p) {
  p = float2(dot(p, float2(127.1, 311.7)), dot(p, float2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

float noise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash2(i).x, hash2(i + float2(1.0, 0.0)).x, u.x),
    mix(hash2(i + float2(0.0, 1.0)).x, hash2(i + float2(1.0, 1.0)).x, u.x),
    u.y
  );
}

float sdRoundedBox(float2 p, float2 b, float r) {
  float2 q = abs(p) - b + float2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

half4 main(float2 frag) {
  float2 halfSize = max(uSize * 0.5, float2(1.0));
  float2 center = frag - halfSize;
  float r = clamp(uParams.w, 1.0, min(halfSize.x, halfSize.y));
  float sdf = sdRoundedBox(center, halfSize, r);
  float inside = -sdf;
  if (inside < -1.0) return half4(0.0);

  float preset = uParams.x;
  float mat = uParams.y;
  float intens = clamp(uParams.z, 0.0, 1.0);
  float bw = max(12.0 * uDensity, min(uSize.x, uSize.y) * 0.28);
  float prox = exp(-max(inside, 0.0) / bw);
  float p2 = prox * prox;

  // Compute analytic gradient of the rounded-box SDF as surface edge normal (guarded against 0-length)
  float2 eps = float2(1.0, 0.0);
  float2 grad = float2(
    sdRoundedBox(center + eps.xy, halfSize, r) - sdRoundedBox(center - eps.xy, halfSize, r),
    sdRoundedBox(center + eps.yx, halfSize, r) - sdRoundedBox(center - eps.yx, halfSize, r)
  );
  float gLen = length(grad);
  float2 nrm = gLen > 0.0001 ? grad / gLen : float2(0.0, -1.0);

  float2 lightRaw = float2(uLight.x, uLight.y);
  float lLen = length(lightRaw);
  float2 light2 = lLen > 0.0001 ? lightRaw / lLen : float2(-0.6, -0.8);
  float lit = max(dot(-nrm, light2), 0.0);
  float shade = max(dot(nrm, light2), 0.0);

  // ElementalUI lens material signatures (all 5 materials reflected on dock + preview lens)
  float2 uv = (frag + uOffset) / max(uDensity * 120.0, 1.0);
  float3 matTint = float3(0.0);
  float matGlow = 0.0;
  float matMix = 0.0;
  if (mat > 0.5 && mat < 1.5) {
    // water caustics
    float w = noise(uv * 2.2 + float2(uTime * 0.22, -uTime * 0.14));
    matGlow = smoothstep(0.62, 0.96, w) * 0.22 * intens;
    matTint = mix(float3(0.45, 0.78, 0.96), uAccent.rgb, 0.45);
    matMix = 0.22 * intens;
  } else if (mat >= 1.5 && mat < 2.5) {
    // quartz crystalline facets
    float2 q = uv * 3.0;
    float2 cell = floor(q);
    float2 f = fract(q);
    float d = length((hash2(cell) - f));
    float2 tilt = hash2(cell * 1.7) * 2.0 - 1.0;
    matGlow = max(dot(normalize(tilt + 0.01), light2), 0.0) * (1.0 - smoothstep(0.25, 0.75, d)) * 0.26 * intens;
    matTint = mix(float3(0.90, 0.94, 1.0), uAccent.rgb, 0.35);
    matMix = 0.20 * intens;
  } else if (mat >= 2.5 && mat < 3.5) {
    // slate cleavage bands
    float band = noise(float2(uv.x * 1.8, uv.y * 14.0));
    matGlow = (band - 0.5) * 0.18 * intens;
    matTint = mix(float3(0.20, 0.25, 0.32), uAccent.rgb, 0.28);
    matMix = 0.28 * intens;
  } else if (mat >= 3.5 && mat < 4.5) {
    // vesicular basalt
    float pit = smoothstep(0.60, 0.86, noise(uv * 9.0));
    matGlow = pit * 0.16 * intens;
    matTint = float3(0.08, 0.09, 0.11);
    matMix = 0.32 * intens;
  } else if (mat >= 4.5) {
    // porous limestone
    float pores = noise(uv * 12.0) * 0.65 + noise(uv * 24.0) * 0.35;
    matGlow = smoothstep(0.64, 0.94, pores) * 0.16 * intens;
    matTint = mix(float3(0.80, 0.75, 0.66), uAccent.rgb, 0.25);
    matMix = 0.26 * intens;
  }

  // Chromatic aberration edge fringe (strongest in prism / Liquid Glass, subtle elsewhere)
  float caGain = (preset >= 4.5) ? 0.95 : ((preset >= 1.5 && preset < 3.5) ? 0.18 : 0.08);
  float fringeShift = caGain * 0.25 * bw;
  float fr = exp(-max(inside - fringeShift, 0.0) / bw);
  float fb = exp(-max(inside + fringeShift, 0.0) / bw);
  float3 fresnelRgb = float3(fr * fr, p2, fb * fb) * (0.28 + 0.32 * intens);

  // Sharp hairline edge + specular highlight + subtle bottom bevel (avoid pow(0, y) on Adreno)
  float hairline = exp(-max(inside, 0.0) / max(1.35 * uDensity, 1.0)) * (0.36 + 0.24 * lit);
  float l2 = lit * lit;
  float spec = ((l2 * l2 * lit) * p2 * (0.44 + 0.36 * intens)) + max(matGlow, 0.0) * (0.45 + 0.55 * p2);
  float grain = (hash2(frag * 0.5).x - 0.5) * ((preset >= 1.5 && preset < 3.5) ? 0.055 : 0.018);

  float3 tintRgb = mix(uTint.rgb, matTint, matMix);
  float bodyAlpha = 0.24 + 0.24 * intens;
  if (preset >= 2.5 && preset < 3.5) {
    // milk / Blurry
    tintRgb = mix(tintRgb, float3(0.95, 0.96, 0.98), 0.45);
    bodyAlpha = 0.34 + 0.24 * intens;
  } else if (preset >= 3.5 && preset < 4.5) {
    // smoke
    tintRgb = mix(tintRgb, float3(0.02, 0.03, 0.04), 0.65);
    bodyAlpha = 0.44 + 0.26 * intens;
  } else if (preset >= 4.5) {
    // prism / Liquid Glass
    bodyAlpha = 0.18 + 0.20 * intens;
  }

  float3 edgeHighlight = mix(float3(1.0), uAccent.rgb, 0.35) * (hairline + spec);
  float3 rgb = tintRgb * bodyAlpha + fresnelRgb * mix(float3(1.0), uAccent.rgb, 0.25) + edgeHighlight + float3(grain) - float3(shade * p2 * 0.08);
  float aa = clamp(inside + 0.5, 0.0, 1.0);
  float fresnelAlpha = max(fresnelRgb.r, max(fresnelRgb.g, fresnelRgb.b)) * 0.45;
  float outAlpha = clamp((bodyAlpha + hairline * 0.65 + spec * 0.35 + fresnelAlpha) * aa, 0.0, 0.90);
  float3 premul = clamp(rgb * aa, float3(0.0), float3(outAlpha));
  return half4(premul, outAlpha);
}
"""
}
