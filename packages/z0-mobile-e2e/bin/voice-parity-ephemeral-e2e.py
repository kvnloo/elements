#!/usr/bin/env python3
"""Live S22+ FocusSafe VD E2E proof for Elements voice/text/touch settings parity
and ephemeral interactive UI surfaces (`window.elements` bridge).

Tests Kevin's exact complex use case WITHOUT any built-in theme-cycler feature in the app:
  1. All-settings parity: /font, /setting, /theme driven through the real Home composer.
  2. Ephemeral Omarchy Button Cycler: dynamically served HTML+JS micro-app mounted via
     `/surface` using `window.elements.call("apply_palette", ...)` — tapping its on-screen
     `Next theme` button re-skins the ENTIRE native Elements Android app live on every tap.
  3. Ephemeral 100-Theme @ 2s-Each Auto-Showcase: dynamically served HTML+JS micro-app
     holding 100 real Omarchy themes (from launch-videos/films/omarchy-themes-v3) running a
     2000ms timer calling `window.elements.call("apply_palette", ...)` autonomously while
     capturing time-series screenshots proving the native app re-skins every 2s without touch.
  4. Clean Dismiss & Restore + FocusSafe Display 0 invariant + zero crash/ANR logcat audit.

Run:
  uv run --with pillow --with numpy packages/z0-mobile-e2e/bin/voice-parity-ephemeral-e2e.py \
    --serial RFCTA1RZAQY --out /tmp/elements-voice-ephemeral-e2e
"""
from __future__ import annotations

import argparse
import http.server
import json
import re
import socketserver
import subprocess
import sys
import threading
import time
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path.home() / "workspace/repos/chatgpt-driver"))
import fsd  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from e2e_env import Z0_COMPONENT, Z0_PKG  # noqa: E402

PKG = Z0_PKG
COMPONENT = Z0_COMPONENT
PORT = 18923
OMARCHY_THEMES_RS = (
    Path.home() / "workspace/repos/launch-videos/films/omarchy-themes-v3/src/src/themes.rs"
)


def load_img(path: str) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGB"), dtype=np.int16)


def region_diff_pct(a: np.ndarray, b: np.ndarray, top_frac: float = 0.08, bottom_frac: float = 0.52) -> float:
    """Pixel change % on the NATIVE Elements app chrome above the floating ephemeral overlay."""
    h = a.shape[0]
    y0, y1 = int(h * top_frac), int(h * bottom_frac)
    d = np.abs(a[y0:y1] - b[y0:y1]).max(axis=2)
    return float((d > 12).mean() * 100)


def mean_rgb_region(img: np.ndarray, top_frac: float = 0.08, bottom_frac: float = 0.45) -> list[float]:
    h = img.shape[0]
    patch = img[int(h * top_frac) : int(h * bottom_frac)]
    return [round(float(patch[:, :, c].mean()), 1) for c in range(3)]


def load_100_omarchy_themes() -> list[dict]:
    """Extracts 100 diverse real Omarchy themes (spanning dark & light & hue families) from themes.rs."""
    themes: list[dict] = []
    if OMARCHY_THEMES_RS.exists():
        src = OMARCHY_THEMES_RS.read_text(encoding="utf-8", errors="ignore")
        pattern = re.compile(
            r'Theme\s*\{\s*'
            r'slug:\s*"([^"]+)",\s*'
            r'name:\s*"([^"]+)",\s*'
            r'light:\s*(true|false),.*?'
            r'contrast:\s*([\d.]+),.*?'
            r'fam:\s*"([^"]+)",\s*'
            r'ground:\s*"(#[0-9a-fA-F]{6})",\s*'
            r'pit:\s*"(#[0-9a-fA-F]{6})",\s*'
            r'lift:\s*"(#[0-9a-fA-F]{6})",\s*'
            r'ink:\s*"(#[0-9a-fA-F]{6})",\s*'
            r'accent:\s*"(#[0-9a-fA-F]{6})",\s*'
            r'accent_small:\s*"(#[0-9a-fA-F]{6})",\s*'
            r'mute:\s*"(#[0-9a-fA-F]{6})",\s*'
            r'on_accent:\s*"(#[0-9a-fA-F]{6})"',
            re.S,
        )
        all_found = []
        for m in pattern.finditer(src):
            all_found.append(
                {
                    "slug": m.group(1),
                    "name": m.group(2),
                    "light": m.group(3) == "true",
                    "contrast": float(m.group(4)),
                    "fam": m.group(5),
                    "ground": m.group(6),
                    "pit": m.group(7),
                    "lift": m.group(8),
                    "ink": m.group(9),
                    "accent": m.group(10),
                    "accent_small": m.group(11),
                    "mute": m.group(12),
                    "on_accent": m.group(13),
                }
            )
        if len(all_found) >= 100:
            # Interleave high-contrast visually distinct dark + light themes first so consecutive
            # 2-second steps have unmistakable visual separation across hues and luminance.
            lights = [t for t in all_found if t["light"]]
            darks = [t for t in all_found if not t["light"]]
            step_d = max(1, len(darks) // 75)
            step_l = max(1, len(lights) // 25)
            picked_d = darks[::step_d][:75]
            picked_l = lights[::step_l][:25]
            di = li = 0
            while len(themes) < 100:
                if len(themes) % 2 == 1 and li < len(picked_l):
                    themes.append(picked_l[li])
                    li += 1
                elif di < len(picked_d):
                    themes.append(picked_d[di])
                    di += 1
                elif li < len(picked_l):
                    themes.append(picked_l[li])
                    li += 1
                else:
                    break

    if len(themes) < 100:
        # Portable deterministic fallback (100 distinct dark & light themes across full hue wheel)
        import colorsys

        themes = []
        for i in range(100):
            light = i % 2 == 1
            h = ((i * 37) % 360) / 360.0
            bg_rgb = colorsys.hls_to_rgb(h, 0.94 if light else 0.11, 0.28 if light else 0.36)
            lift_rgb = colorsys.hls_to_rgb(h, 0.98 if light else 0.17, 0.25 if light else 0.34)
            ac_rgb = colorsys.hls_to_rgb((h + 0.08) % 1.0, 0.42 if light else 0.65, 0.78)
            hex_of = lambda rgb: "#{:02x}{:02x}{:02x}".format(
                *(int(max(0, min(255, round(c * 255)))) for c in rgb)
            )
            themes.append(
                {
                    "slug": f"theme-{i + 1:03d}",
                    "name": f"Palette {i + 1:03d}",
                    "light": light,
                    "contrast": 11.4 if light else 12.1,
                    "fam": "hue",
                    "ground": hex_of(bg_rgb),
                    "pit": "#d8dce2" if light else "#0a0c10",
                    "lift": hex_of(lift_rgb),
                    "ink": "#15181e" if light else "#eceae4",
                    "accent": hex_of(ac_rgb),
                    "accent_small": hex_of(ac_rgb),
                    "mute": "#9aa3b2" if light else "#4a5160",
                    "on_accent": "#ffffff" if light else "#101216",
                }
            )
    return themes[:100]


def build_omarchy_cycler_html(themes: list[dict]) -> str:
    subset = themes[:24]
    data_json = json.dumps(subset)
    return f"""<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; background: var(--background, #121417); color: var(--foreground, #ece6da); font-family: var(--font-sans, system-ui, sans-serif); }}
  .wrap {{ padding: 12px 14px 10px; display: flex; flex-direction: column; gap: 10px; }}
  .top {{ display: flex; align-items: center; justify-content: space-between; gap: 8px; }}
  .name {{ font-size: 16px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }}
  .meta {{ font-family: var(--font-mono, monospace); font-size: 12px; opacity: 0.78; }}
  .swatches {{ display: flex; gap: 4px; height: 14px; border-radius: 6px; overflow: hidden; }}
  .sw {{ flex: 1; }}
  .row {{ display: flex; gap: 8px; }}
  button {{
    min-height: 48px; border-radius: 14px; border: 1px solid var(--border, #333);
    font-size: 15px; font-weight: 700; cursor: pointer; padding: 0 14px;
    background: var(--secondary, #1f2328); color: var(--secondary-foreground, #ece6da);
  }}
  #nextBtn {{
    flex: 2; background: var(--primary, #d7b986); color: var(--primary-foreground, #141210);
    border-color: transparent;
  }}
  .bar {{ height: 3px; border-radius: 99px; background: rgba(128,128,128,0.22); overflow: hidden; }}
  .fill {{ height: 100%; background: var(--primary, #d7b986); transition: width 140ms ease; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div class="name" id="tName">Ready</div>
    <div class="meta" id="tMeta">01 / {len(subset):02d}</div>
  </div>
  <div class="swatches" id="swatches"></div>
  <div class="row">
    <button id="prevBtn" aria-label="Previous theme">Prev</button>
    <button id="nextBtn" aria-label="Next theme">Next theme</button>
  </div>
  <div class="bar"><div class="fill" id="fill" style="width:4%"></div></div>
</div>
<script>
const THEMES = {data_json};
let idx = 0;
function applyThemeVars(v) {{
  if (!v) return;
  const r = document.documentElement.style;
  for (const [k, val] of Object.entries(v)) r.setProperty(k, val);
}}
window.addEventListener("message", (e) => {{
  const d = e.data;
  if (d && d.method === "ui/notifications/host-context-changed" && d.params && d.params.styles) {{
    applyThemeVars(d.params.styles.variables);
  }}
}});
async function show(i) {{
  idx = ((i % THEMES.length) + THEMES.length) % THEMES.length;
  const t = THEMES[idx];
  document.getElementById("tName").textContent = t.name;
  document.getElementById("tMeta").textContent =
    String(idx + 1).padStart(2, "0") + " / " + String(THEMES.length).padStart(2, "0") + " · " + t.ground;
  document.getElementById("fill").style.width = (((idx + 1) / THEMES.length) * 100).toFixed(1) + "%";
  const sw = document.getElementById("swatches");
  sw.innerHTML = [t.ground, t.lift, t.mute, t.accent, t.accent_small, t.ink]
    .map((c) => '<div class="sw" style="background:' + c + '"></div>').join("");
  if (window.elements) {{
    await window.elements.call("apply_palette", t);
  }}
}}
document.getElementById("nextBtn").addEventListener("click", () => show(idx + 1));
document.getElementById("prevBtn").addEventListener("click", () => show(idx - 1));
show(0);
</script>
</body>
</html>"""


def build_omarchy_100_auto_html(themes: list[dict]) -> str:
    data_json = json.dumps(themes)
    return f"""<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; background: var(--background, #121417); color: var(--foreground, #ece6da); font-family: var(--font-sans, system-ui, sans-serif); }}
  .wrap {{ padding: 12px 14px 10px; display: flex; flex-direction: column; gap: 9px; }}
  .top {{ display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }}
  .name {{ font-size: 16px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }}
  .count {{ font-family: var(--font-mono, monospace); font-size: 13px; font-weight: 700; color: var(--primary, #d7b986); }}
  .hexes {{ font-family: var(--font-mono, monospace); font-size: 11px; opacity: 0.78; }}
  .swatches {{ display: flex; gap: 4px; height: 14px; border-radius: 6px; overflow: hidden; }}
  .sw {{ flex: 1; }}
  .row {{ display: flex; gap: 8px; }}
  button {{
    min-height: 46px; flex: 1; border-radius: 14px; border: 1px solid var(--border, #333);
    font-size: 14px; font-weight: 700; background: var(--secondary, #1f2328); color: var(--secondary-foreground, #ece6da);
  }}
  #playBtn {{ background: var(--primary, #d7b986); color: var(--primary-foreground, #141210); border-color: transparent; }}
  .segbar {{ display: flex; gap: 1px; height: 4px; border-radius: 99px; overflow: hidden; background: rgba(128,128,128,0.2); }}
  .seg {{ flex: 1; opacity: 0.25; }}
  .seg.done {{ opacity: 1; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div class="name" id="tName">Loading 100 themes…</div>
    <div class="count" id="tCount">001 / 100</div>
  </div>
  <div class="hexes" id="tHex">2.0s / theme · Omarchy live showcase</div>
  <div class="swatches" id="swatches"></div>
  <div class="row">
    <button id="playBtn" aria-label="Pause showcase">Pause</button>
    <button id="speedBtn" aria-label="Cycle speed">2.0s</button>
    <button id="skipBtn" aria-label="Next showcase theme">Next</button>
  </div>
  <div class="segbar" id="segbar"></div>
</div>
<script>
const THEMES = {data_json};
let idx = 0;
let playing = true;
let intervalMs = 2000;
let timer = null;

function applyThemeVars(v) {{
  if (!v) return;
  const r = document.documentElement.style;
  for (const [k, val] of Object.entries(v)) r.setProperty(k, val);
}}
window.addEventListener("message", (e) => {{
  const d = e.data;
  if (d && d.method === "ui/notifications/host-context-changed" && d.params && d.params.styles) {{
    applyThemeVars(d.params.styles.variables);
  }}
}});

const segbar = document.getElementById("segbar");
THEMES.forEach((t) => {{
  const el = document.createElement("div");
  el.className = "seg";
  el.style.background = t.accent;
  segbar.appendChild(el);
}});

async function show(i) {{
  idx = ((i % THEMES.length) + THEMES.length) % THEMES.length;
  const t = THEMES[idx];
  document.getElementById("tName").textContent = t.name;
  document.getElementById("tCount").textContent =
    String(idx + 1).padStart(3, "0") + " / " + String(THEMES.length).padStart(3, "0");
  document.getElementById("tHex").textContent =
    (intervalMs / 1000).toFixed(1) + "s · " + t.ground + " · " + t.accent + " · " + t.contrast.toFixed(1) + ":1";
  document.getElementById("swatches").innerHTML = [t.ground, t.lift, t.mute, t.accent, t.accent_small, t.ink]
    .map((c) => '<div class="sw" style="background:' + c + '"></div>').join("");
  Array.from(segbar.children).forEach((el, pos) => {{
    el.className = pos <= idx ? "seg done" : "seg";
  }});
  if (window.elements) {{
    await window.elements.call("apply_palette", t);
  }}
}}

function schedule() {{
  clearInterval(timer);
  if (playing) {{
    timer = setInterval(() => {{ void show(idx + 1); }}, intervalMs);
  }}
}}

document.getElementById("playBtn").addEventListener("click", () => {{
  playing = !playing;
  document.getElementById("playBtn").textContent = playing ? "Pause" : "Play";
  schedule();
}});
document.getElementById("speedBtn").addEventListener("click", () => {{
  intervalMs = intervalMs === 2000 ? 1000 : intervalMs === 1000 ? 3000 : 2000;
  document.getElementById("speedBtn").textContent = (intervalMs / 1000).toFixed(1) + "s";
  schedule();
}});
document.getElementById("skipBtn").addEventListener("click", () => {{ void show(idx + 1); schedule(); }});

void show(0);
schedule();
</script>
</body>
</html>"""


class EphemeralServer:
    def __init__(self, routes: dict[str, str]):
        self.routes = routes
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                path = self.path.split("?", 1)[0]
                body = outer.routes.get(path)
                if body is None:
                    self.send_response(404)
                    self.end_headers()
                    return
                encoded = body.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(encoded)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(encoded)

            def log_message(self, format, *args):  # noqa: A002
                pass

        socketserver.TCPServer.allow_reuse_address = True
        self.httpd = socketserver.TCPServer(("127.0.0.1", PORT), Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def start(self):
        self.thread.start()

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def adb(serial: str, *args: str) -> str:
    return subprocess.check_output(["adb", "-s", serial, *args], text=True, stderr=subprocess.STDOUT)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    themes = load_100_omarchy_themes()

    routes = {
        "/omarchy-cycler.html": build_omarchy_cycler_html(themes),
        "/omarchy-100-auto.html": build_omarchy_100_auto_html(themes),
    }
    server = EphemeralServer(routes)
    server.start()
    adb(args.serial, "reverse", f"tcp:{PORT}", f"tcp:{PORT}")

    receipt: dict = {
        "serial": args.serial,
        "theme_count": len(themes),
        "first_themes": [t["name"] for t in themes[:8]],
        "checks": {},
        "failures": [],
        "focus": [],
        "screenshots": {},
    }

    def check(name: str, ok: bool, detail=None):
        receipt["checks"][name] = {"ok": bool(ok), "detail": detail}
        if not ok:
            receipt["failures"].append(name)
        print(("PASS " if ok else "FAIL ") + name, detail if detail is not None else "", flush=True)

    s = fsd.Session(args.serial, name_prefix="z0-voice-ephemeral-e2e", log=lambda *a: print("FSD", *a, flush=True))
    try:
        adb(args.serial, "logcat", "-c")
        s.open()
        s.launch(COMPONENT, PKG)

        nodes = []
        for _ in range(25):
            time.sleep(2)
            nodes = s.dump()
            if len(nodes) > 4:
                break
        if not nodes:
            raise RuntimeError("Elements never rendered an accessibility tree")

        def focus(tag: str) -> bool:
            f = s.focus()
            receipt["focus"].append([tag, *f])
            return f == ("0", "0")

        def shot(name: str) -> str:
            p = str(out / f"{name}.png")
            s.screencap(p)
            receipt["screenshots"][name] = p
            return p

        def find_composer_input():
            cur = s.dump()
            for pat in (r"Search or message", r"Reply to", r"attached-composer-editor"):
                n = fsd.find(cur, pat)
                if n:
                    return n
            # Fallback: find EditText in the bottom 35% of screen
            h = max((n.bounds[3] for n in cur), default=2340)
            edits = [n for n in cur if "EditText" in (n.cls or "") and n.bounds[1] > h * 0.6]
            return edits[-1] if edits else None

        def submit_command(cmd: str):
            inp = find_composer_input()
            if not inp:
                raise RuntimeError(f"composer input not found for command: {cmd}")
            s.tap(*inp.center)
            time.sleep(0.6)
            # Clear existing text if clear button exists
            clr = fsd.find(s.dump(), r"Clear search")
            if clr:
                s.tap(*clr.center)
                time.sleep(0.4)
                inp = find_composer_input() or inp
                s.tap(*inp.center)
                time.sleep(0.4)
            s.type(cmd)
            time.sleep(0.8)
            # Tap Send button (or send key)
            cur = s.dump()
            send = (
                fsd.find(cur, r"^Send")
                or fsd.find(cur, r"^Run")
                or fsd.find(cur, r"Start new chat")
            )
            if send:
                s.tap(*send.center)
            else:
                s.key(66)  # KEYCODE_ENTER
            time.sleep(1.4)
            focus("cmd:" + cmd[:28])

        focus("launched")
        home0 = shot("00-home-baseline")

        # --- 1. Settings Voice/Text Parity ---
        submit_command("/font 18")
        submit_command("/setting tool_calls zen")
        submit_command("/theme ocean")
        ocean_shot = shot("01-theme-ocean")
        submit_command("/theme ember")
        ember_shot = shot("02-theme-ember")
        parity_delta = region_diff_pct(load_img(ocean_shot), load_img(ember_shot), 0.06, 0.85)
        check(
            "settings-parity-commands",
            parity_delta > 2.5,
            {"ocean_vs_ember_diff_pct": round(parity_delta, 2)},
        )

        # --- 2. Ephemeral Omarchy Button Cycler (NO built-in theme cycler!) ---
        submit_command(
            f"/surface http://127.0.0.1:{PORT}/omarchy-cycler.html?title=Omarchy+Cycler&height=168"
        )
        time.sleep(2.5)
        cycler_nodes = s.dump()
        overlay_open = (
            fsd.find(cycler_nodes, r"Omarchy Cycler") is not None
            or fsd.find(cycler_nodes, r"Close ephemeral overlay") is not None
        )
        check("ephemeral-cycler-mounted", overlay_open)

        cycler_shots = [shot("03-cycler-0")]
        cycler_rgbs = [mean_rgb_region(load_img(cycler_shots[0]))]
        cycler_deltas: list[float] = []

        for step in range(1, 4):
            cur = s.dump()
            next_btn = fsd.find(cur, r"Next theme")
            if next_btn:
                s.tap(*next_btn.center)
            else:
                # WebView button geometry fallback: right side of overlay button row
                close_node = fsd.find(cur, r"Close ephemeral overlay")
                if not close_node:
                    raise RuntimeError("ephemeral overlay disappeared")
                bx = int(close_node.bounds[2] * 0.68)
                by = int(close_node.bounds[3] + 290)
                s.tap(bx, by)
            time.sleep(1.3)
            focus(f"cycler-tap-{step}")
            p = shot(f"03-cycler-{step}")
            cycler_shots.append(p)
            img_prev = load_img(cycler_shots[-2])
            img_cur = load_img(p)
            cycler_rgbs.append(mean_rgb_region(img_cur))
            cycler_deltas.append(round(region_diff_pct(img_prev, img_cur), 2))

        check(
            "ephemeral-cycler-reskins-native-app",
            sum(1 for d in cycler_deltas if d > 2.0) >= 2,
            {"native_chrome_deltas_pct": cycler_deltas, "native_mean_rgbs": cycler_rgbs},
        )

        # --- 3. 100-Theme @ 2-Seconds-Each Autonomous Ephemeral Showcase ---
        # Close button cycler cleanly first
        close_btn = fsd.find(s.dump(), r"Close ephemeral overlay")
        if close_btn:
            s.tap(*close_btn.center)
            time.sleep(1.0)

        submit_command(
            f"/surface http://127.0.0.1:{PORT}/omarchy-100-auto.html?title=Omarchy+100&height=176"
        )
        time.sleep(1.4)
        auto_shots = [shot("04-auto100-t0")]
        auto_rgbs = [mean_rgb_region(load_img(auto_shots[0]))]
        auto_deltas: list[float] = []

        # Hands off! Wait passively across 3 autonomous 2-second ticks.
        for tick in range(1, 4):
            time.sleep(2.2)
            focus(f"auto100-tick-{tick}")
            p = shot(f"04-auto100-t{tick}")
            auto_shots.append(p)
            delta = round(region_diff_pct(load_img(auto_shots[-2]), load_img(p)), 2)
            auto_deltas.append(delta)
            auto_rgbs.append(mean_rgb_region(load_img(p)))

        check(
            "ephemeral-100-themes-2s-auto-reskins-native-app",
            sum(1 for d in auto_deltas if d > 2.0) >= 2,
            {"native_chrome_deltas_pct": auto_deltas, "native_mean_rgbs": auto_rgbs},
        )

        # --- 4. Dismiss & Clean Restore ---
        close_btn = fsd.find(s.dump(), r"Close ephemeral overlay")
        if close_btn:
            s.tap(*close_btn.center)
            time.sleep(1.2)
        restored_shot = shot("05-restored")
        overlay_gone = fsd.find(s.dump(), r"Close ephemeral overlay") is None
        check("ephemeral-dismiss-restores", overlay_gone)

        # --- 5. FocusSafe & Crash/ANR Hygiene ---
        all_focus_ok = all(entry[1] == "0" and entry[2] == "0" for entry in receipt["focus"])
        check("focus-safe-display-0", all_focus_ok, {"samples": len(receipt["focus"])})

        logs = adb(args.serial, "logcat", "-d", "-v", "brief")
        log_lines = logs.splitlines()
        crashes: list[str] = []
        for idx, line in enumerate(log_lines):
            if "ANR in " in line and PKG in line:
                crashes.append(line)
            elif "FATAL EXCEPTION" in line:
                window = "\n".join(log_lines[idx : idx + 6])
                if f"Process: {PKG}" in window:
                    crashes.append(window.splitlines()[0] + " | " + next((l for l in log_lines[idx : idx + 6] if PKG in l), ""))
        check("zero-crash-anr", len(crashes) == 0, {"crashes": crashes[:5]})

        receipt["ok"] = len(receipt["failures"]) == 0
    finally:
        s.close()
        server.stop()
        try:
            adb(args.serial, "reverse", "--remove", f"tcp:{PORT}")
        except Exception:
            pass
        (out / "voice_parity_ephemeral_receipt.json").write_text(
            json.dumps(receipt, indent=2), encoding="utf-8"
        )
        print("RECEIPT:", out / "voice_parity_ephemeral_receipt.json", flush=True)

    sys.exit(0 if receipt.get("ok") else 1)


if __name__ == "__main__":
    main()
