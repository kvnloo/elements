/** Host CSS and GPU-accelerated Canvas2D renderer for compact 240dp lanes-kit voice orbs. */
export const LANES_HOST_STYLE =
  "#dash-lanes{width:240px;height:240px;border-radius:50%;overflow:hidden;position:relative}#dash-lanes>canvas{display:block;width:240px;height:240px}";

/**
 * Runs inside the sandboxed lanes-kit WebView right before the kit script.
 *
 * In compact orb mode, lanes-kit writes an SVG string to `#dash-lanes.innerHTML` on every animation
 * frame (30-45 KB / 229-615 elements). Intercepting that write onto a single persistent DPR-scaled
 * `<canvas>` eliminates DOM teardown/parse/layout churn on Android WebView so the frame fits well
 * inside the 8.33 ms 120 Hz frame budget, while falling back cleanly to SVG on any unsupported tag.
 */
export const LANES_CANVAS_RUNTIME_SCRIPT = `(function(){
  var root = document.getElementById("dash-lanes");
  var optEl = document.getElementById("dash-lanes-options");
  if (!root || !optEl) return;
  var opts;
  try { opts = JSON.parse(optEl.textContent || "{}"); } catch (_) { return; }
  if (opts && opts.expanded) return;

  var desc = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  if (!desc || typeof desc.set !== "function" || typeof Path2D !== "function") return;
  var nativeSet = desc.set;
  var nativeGet = desc.get;

  var ORB_CSS = 240;
  var dpr = Math.min(window.devicePixelRatio || 1, 3);
  var canvas = document.createElement("canvas");
  canvas.width = Math.round(ORB_CSS * dpr);
  canvas.height = Math.round(ORB_CSS * dpr);
  canvas.setAttribute("role", "img");
  var ctx = canvas.getContext("2d");
  if (!ctx) return;

  root.appendChild(canvas);

  var renderer = "canvas";
  var lastLabel = "";
  var frames = 0;
  var lastTs = 0;
  var droppedOver10ms = 0;
  var RING = 120;
  var frameIntervals = new Float64Array(RING);
  var drawDurations = new Float64Array(RING);
  var intervalCount = 0;
  var drawCount = 0;

  function percentile(arr, count, p) {
    if (count === 0) return 0;
    var copy = [];
    for (var i = 0; i < count; i++) copy.push(arr[i]);
    copy.sort(function(a, b) { return a - b; });
    var idx = Math.min(count - 1, Math.floor((count - 1) * p));
    return copy[idx];
  }

  function average(arr, count) {
    if (count === 0) return 0;
    var sum = 0;
    for (var i = 0; i < count; i++) sum += arr[i];
    return sum / count;
  }

  window.__z0OrbMetrics = function() {
    var avgFrameMs = average(frameIntervals, intervalCount);
    return {
      renderer: renderer,
      frames: frames,
      fps: avgFrameMs > 0 ? 1000 / avgFrameMs : 0,
      avgFrameMs: avgFrameMs,
      p95FrameMs: percentile(frameIntervals, intervalCount, 0.95),
      avgDrawMs: average(drawDurations, drawCount),
      p95DrawMs: percentile(drawDurations, drawCount, 0.95),
      droppedOver10ms: droppedOver10ms,
      dpr: dpr
    };
  };

  var TAG_RE = /<(\\/?)([a-zA-Z][\\w-]*)([^>]*?)(\\/?)>/g;
  var ATTR_RE = /([\\w:-]+)="([^"]*)"/g;
  var TRANSFORM_RE = /(translate|scale|rotate)\\(([^)]+)\\)/g;

  function parseAttrs(raw) {
    var out = Object.create(null);
    if (!raw) return out;
    ATTR_RE.lastIndex = 0;
    var m;
    while ((m = ATTR_RE.exec(raw)) !== null) {
      out[m[1]] = m[2];
    }
    return out;
  }

  function colorWithOpacity(color, opacity) {
    if (!(opacity < 1)) return color;
    var a = opacity < 0 ? 0 : opacity;
    if (color.charCodeAt(0) === 35) {
      if (color.length === 7) {
        var r = parseInt(color.slice(1, 3), 16);
        var g = parseInt(color.slice(3, 5), 16);
        var b = parseInt(color.slice(5, 7), 16);
        return "rgba(" + r + "," + g + "," + b + "," + a + ")";
      }
      if (color.length === 4) {
        var r3 = parseInt(color.charAt(1) + color.charAt(1), 16);
        var g3 = parseInt(color.charAt(2) + color.charAt(2), 16);
        var b3 = parseInt(color.charAt(3) + color.charAt(3), 16);
        return "rgba(" + r3 + "," + g3 + "," + b3 + "," + a + ")";
      }
    }
    return color;
  }

  function resolvePaint(paint, grads) {
    if (!paint || paint === "none") return null;
    if (paint.indexOf("url(#") === 0 && paint.charCodeAt(paint.length - 1) === 41) {
      return grads.get(paint.slice(5, -1)) || null;
    }
    return paint;
  }

  function applyTransform(transform) {
    TRANSFORM_RE.lastIndex = 0;
    var m;
    while ((m = TRANSFORM_RE.exec(transform)) !== null) {
      var parts = m[2].trim().split(/[\\s,]+/);
      if (m[1] === "translate") {
        ctx.translate(Number(parts[0]) || 0, Number(parts[1]) || 0);
      } else if (m[1] === "scale") {
        var sx = Number(parts[0]);
        if (!Number.isFinite(sx)) sx = 1;
        var sy = parts.length > 1 ? Number(parts[1]) : sx;
        if (!Number.isFinite(sy)) sy = sx;
        ctx.scale(sx, sy);
      } else if (m[1] === "rotate") {
        var deg = Number(parts[0]) || 0;
        if (parts.length >= 3) {
          var cx = Number(parts[1]) || 0;
          var cy = Number(parts[2]) || 0;
          ctx.translate(cx, cy);
          ctx.rotate(deg * Math.PI / 180);
          ctx.translate(-cx, -cy);
        } else {
          ctx.rotate(deg * Math.PI / 180);
        }
      }
    }
  }

  function paintShape(attrs, grads, pathObj, allowFill) {
    var fillAttr = attrs.fill;
    var strokeAttr = attrs.stroke;
    var fillPaint = allowFill
      ? (fillAttr === undefined ? (strokeAttr === undefined ? "#000000" : null) : resolvePaint(fillAttr, grads))
      : null;
    var strokePaint = resolvePaint(strokeAttr, grads);
    if (!fillPaint && !strokePaint) return;

    var baseAlpha = ctx.globalAlpha;
    var elemOpacity = attrs.opacity !== undefined ? Number(attrs.opacity) : 1;
    if (!Number.isFinite(elemOpacity)) elemOpacity = 1;
    if (elemOpacity <= 0) return;

    if (fillPaint) {
      var fillOp = attrs["fill-opacity"] !== undefined ? Number(attrs["fill-opacity"]) : 1;
      if (!Number.isFinite(fillOp)) fillOp = 1;
      var fa = baseAlpha * elemOpacity * fillOp;
      if (fa > 0) {
        ctx.globalAlpha = fa;
        ctx.fillStyle = fillPaint;
        if (pathObj) ctx.fill(pathObj);
        else ctx.fill();
      }
    }

    if (strokePaint) {
      var strokeOp = attrs["stroke-opacity"] !== undefined ? Number(attrs["stroke-opacity"]) : 1;
      if (!Number.isFinite(strokeOp)) strokeOp = 1;
      var sw = attrs["stroke-width"] !== undefined ? Number(attrs["stroke-width"]) : 1;
      if (!Number.isFinite(sw)) sw = 1;
      var sa = baseAlpha * elemOpacity * strokeOp;
      if (sa > 0 && sw > 0) {
        ctx.globalAlpha = sa;
        ctx.strokeStyle = strokePaint;
        ctx.lineWidth = sw;
        var cap = attrs["stroke-linecap"];
        if (cap) ctx.lineCap = cap;
        var dash = attrs["stroke-dasharray"];
        if (dash && dash !== "none") {
          var dashNums = dash.trim().split(/[\\s,]+/).map(Number).filter(Number.isFinite);
          ctx.setLineDash(dashNums);
        }
        if (pathObj) ctx.stroke(pathObj);
        else ctx.stroke();
        if (dash && dash !== "none") ctx.setLineDash([]);
        if (cap) ctx.lineCap = "butt";
      }
    }

    ctx.globalAlpha = baseAlpha;
  }

  function renderSvgToCanvas(svg) {
    if (typeof svg !== "string" || svg.indexOf("<svg") === -1) return false;

    var grads = new Map();
    var activeGrad = null;
    var activeGradId = "";
    var groupDepth = 0;
    var sawSvg = false;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    TAG_RE.lastIndex = 0;
    var match;
    try {
      while ((match = TAG_RE.exec(svg)) !== null) {
        var closing = match[1] === "/";
        var tag = match[2];
        var rawAttrs = match[3];
        var selfClosing = match[4] === "/" || (rawAttrs.length > 0 && rawAttrs.charCodeAt(rawAttrs.length - 1) === 47);

        if (closing) {
          if (tag === "g") {
            if (groupDepth > 0) {
              groupDepth--;
              ctx.restore();
            }
          } else if (tag === "linearGradient" || tag === "radialGradient") {
            if (activeGrad && activeGradId) grads.set(activeGradId, activeGrad);
            activeGrad = null;
            activeGradId = "";
          }
          continue;
        }

        var attrs = parseAttrs(rawAttrs);

        if (tag === "svg") {
          sawSvg = true;
          var vb = (attrs.viewBox || "0 0 240 240").trim().split(/[\\s,]+/);
          var vx = Number(vb[0]) || 0;
          var vy = Number(vb[1]) || 0;
          var vw = Number(vb[2]) || ORB_CSS;
          var vh = Number(vb[3]) || ORB_CSS;
          var sx = canvas.width / vw;
          var sy = canvas.height / vh;
          ctx.setTransform(sx, 0, 0, sy, -vx * sx, -vy * sy);
          var label = attrs["aria-label"] || "";
          if (label !== lastLabel) {
            lastLabel = label;
            if (label) canvas.setAttribute("aria-label", label);
            else canvas.removeAttribute("aria-label");
          }
        } else if (tag === "defs" || tag === "title") {
          continue;
        } else if (tag === "linearGradient") {
          activeGradId = attrs.id || "";
          activeGrad = ctx.createLinearGradient(
            Number(attrs.x1) || 0,
            Number(attrs.y1) || 0,
            Number(attrs.x2) || 0,
            Number(attrs.y2) || 0
          );
          if (selfClosing && activeGradId) {
            grads.set(activeGradId, activeGrad);
            activeGrad = null;
            activeGradId = "";
          }
        } else if (tag === "radialGradient") {
          activeGradId = attrs.id || "";
          var rcx = Number(attrs.cx) || 0;
          var rcy = Number(attrs.cy) || 0;
          var rr = Number(attrs.r) || 0;
          activeGrad = ctx.createRadialGradient(rcx, rcy, 0, rcx, rcy, Math.max(0, rr));
          if (selfClosing && activeGradId) {
            grads.set(activeGradId, activeGrad);
            activeGrad = null;
            activeGradId = "";
          }
        } else if (tag === "stop") {
          if (activeGrad) {
            var offRaw = attrs.offset || "0";
            var off = offRaw.indexOf("%") !== -1 ? parseFloat(offRaw) / 100 : parseFloat(offRaw);
            if (!Number.isFinite(off)) off = 0;
            if (off < 0) off = 0;
            else if (off > 1) off = 1;
            var stopOp = attrs["stop-opacity"] !== undefined ? Number(attrs["stop-opacity"]) : 1;
            if (!Number.isFinite(stopOp)) stopOp = 1;
            var stopColor = attrs["stop-color"] || "#000000";
            activeGrad.addColorStop(off, colorWithOpacity(stopColor, stopOp));
          }
        } else if (tag === "g") {
          if (!selfClosing) {
            ctx.save();
            groupDepth++;
            if (attrs.opacity !== undefined) {
              var gop = Number(attrs.opacity);
              if (Number.isFinite(gop)) ctx.globalAlpha *= Math.max(0, Math.min(1, gop));
            }
            if (attrs.transform) applyTransform(attrs.transform);
          }
        } else if (tag === "circle") {
          var cr = Number(attrs.r) || 0;
          if (cr > 0) {
            ctx.beginPath();
            ctx.arc(Number(attrs.cx) || 0, Number(attrs.cy) || 0, cr, 0, Math.PI * 2);
            paintShape(attrs, grads, null, true);
          }
        } else if (tag === "path") {
          if (attrs.d) {
            paintShape(attrs, grads, new Path2D(attrs.d), true);
          }
        } else if (tag === "rect") {
          var rw = Number(attrs.width) || 0;
          var rh = Number(attrs.height) || 0;
          if (rw > 0 && rh > 0) {
            var rx = Number(attrs.rx) || 0;
            var x = Number(attrs.x) || 0;
            var y = Number(attrs.y) || 0;
            ctx.beginPath();
            if (rx > 0 && typeof ctx.roundRect === "function") {
              ctx.roundRect(x, y, rw, rh, rx);
            } else {
              ctx.rect(x, y, rw, rh);
            }
            paintShape(attrs, grads, null, true);
          }
        } else if (tag === "line") {
          ctx.beginPath();
          ctx.moveTo(Number(attrs.x1) || 0, Number(attrs.y1) || 0);
          ctx.lineTo(Number(attrs.x2) || 0, Number(attrs.y2) || 0);
          paintShape(attrs, grads, null, false);
        } else {
          while (groupDepth > 0) {
            groupDepth--;
            ctx.restore();
          }
          return false;
        }
      }
    } catch (_) {
      while (groupDepth > 0) {
        groupDepth--;
        ctx.restore();
      }
      return false;
    }

    while (groupDepth > 0) {
      groupDepth--;
      ctx.restore();
    }
    return sawSvg;
  }

  function recordFrame(startMs, endMs) {
    if (lastTs > 0) {
      var dt = startMs - lastTs;
      frameIntervals[intervalCount % RING] = dt;
      if (intervalCount < RING) intervalCount++;
      if (dt > 10.5) droppedOver10ms++;
    }
    lastTs = startMs;
    drawDurations[drawCount % RING] = endMs - startMs;
    if (drawCount < RING) drawCount++;
    frames++;
  }

  Object.defineProperty(root, "innerHTML", {
    configurable: true,
    get: function() {
      return nativeGet ? nativeGet.call(root) : "";
    },
    set: function(value) {
      var t0 = performance.now();
      if (renderSvgToCanvas(value)) {
        recordFrame(t0, performance.now());
        return;
      }
      renderer = "svg";
      if (canvas.parentNode === root) root.removeChild(canvas);
      delete root.innerHTML;
      nativeSet.call(root, value);
    }
  });
})();`;
