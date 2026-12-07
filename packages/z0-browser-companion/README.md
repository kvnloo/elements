# Elements Local Sparks Companion (Manifest V3)

Zero-dependency, auditable Chrome / Brave / Arc extension that captures pages you spend time on (or click to save) straight to your **localhost** Elements Sparks inbox — never to a cloud service.

## 30-Second Install ("Load Unpacked")

1. Open `chrome://extensions` (or `brave://extensions` / `arc://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this folder: `packages/z0-browser-companion`.
4. Copy your local companion token from your Elements base directory:
   ```bash
   cat ~/.t3/sparks/companion.token
   ```
5. Click the **Elements Sparks** toolbar icon, paste the token, confirm the port (default `3773`), and click **Save**.

## Privacy & Security Guarantees

- **Strict host permission:** `host_permissions` is locked to `http://127.0.0.1/*` only. No `<all_urls>`, no remote domains, no analytics, no cookies read.
- **Minimal permissions:** `activeTab`, `storage`, and `tabs` only.
- **Explicit allowlist:** Auto-capture only fires for domains enabled in your allowlist (`youtube.com`, `youtu.be`, `x.com`, `twitter.com`, `github.com`, `arxiv.org`, `news.ycombinator.com` by default) after **≥20 seconds** of active dwell time, or when you explicitly click **Save this page as Spark**.
- **Tracking & secret hygiene:** Strips `utm_*`, `fbclid`, `gclid`, `si`, and similar trackers; refuses any URL pointing to localhost/private networks or containing sensitive query/hash parameters (`token`, `code`, `auth`, `key`, `session`, `password`, `secret`).
- **Loopback + token authenticated:** The local Elements server rejects non-loopback requests and proxy-forwarded headers with `403`, and requires `x-elements-companion-token` matching `<baseDir>/sparks/companion.token` (`0600`).
