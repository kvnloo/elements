/* global chrome, document */
const BUILTIN_DOMAINS = [
  "youtube.com",
  "youtu.be",
  "x.com",
  "twitter.com",
  "github.com",
  "arxiv.org",
  "news.ycombinator.com",
];

const enabledToggle = document.getElementById("enabledToggle");
const enabledLabel = document.getElementById("enabledLabel");
const portInput = document.getElementById("portInput");
const tokenInput = document.getElementById("tokenInput");
const saveConfigBtn = document.getElementById("saveConfigBtn");
const saveNowBtn = document.getElementById("saveNowBtn");
const domainsList = document.getElementById("domainsList");
const newDomainInput = document.getElementById("newDomainInput");
const addDomainBtn = document.getElementById("addDomainBtn");
const statusText = document.getElementById("statusText");

let currentConfig = {
  enabled: true,
  port: 3773,
  token: "",
  allowlist: [...BUILTIN_DOMAINS],
};

function setStatus(message, tone = "") {
  statusText.textContent = message;
  statusText.className = tone ? `status ${tone}` : "status";
}

function normalizeDomain(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./, "");
}

function persistConfig(nextConfig, feedbackMessage) {
  currentConfig = nextConfig;
  chrome.runtime.sendMessage({ type: "saveConfig", config: nextConfig }, (response) => {
    if (response?.ok) {
      currentConfig = response.config;
      render();
      if (feedbackMessage) setStatus(feedbackMessage, "ok");
    } else {
      setStatus("Could not save settings.", "err");
    }
  });
}

function render() {
  enabledToggle.checked = Boolean(currentConfig.enabled);
  enabledLabel.textContent = currentConfig.enabled ? "On" : "Off";
  portInput.value = String(currentConfig.port || 3773);
  tokenInput.value = currentConfig.token || "";

  const activeSet = new Set(currentConfig.allowlist || []);
  const allDomains = [...new Set([...BUILTIN_DOMAINS, ...activeSet])];

  domainsList.innerHTML = "";
  for (const domain of allDomains) {
    const chip = document.createElement("button");
    chip.type = "button";
    const isActive = activeSet.has(domain);
    chip.className = isActive ? "domain-chip active" : "domain-chip";
    chip.textContent = isActive ? `✓ ${domain}` : domain;
    chip.addEventListener("click", () => {
      const nextAllowlist = new Set(currentConfig.allowlist || []);
      if (nextAllowlist.has(domain)) {
        nextAllowlist.delete(domain);
      } else {
        nextAllowlist.add(domain);
      }
      persistConfig({ ...currentConfig, allowlist: [...nextAllowlist] }, `Updated ${domain}`);
    });
    domainsList.appendChild(chip);
  }
}

enabledToggle.addEventListener("change", () => {
  persistConfig(
    { ...currentConfig, enabled: enabledToggle.checked },
    enabledToggle.checked ? "Auto-capture enabled (≥20s dwell)." : "Auto-capture paused.",
  );
});

saveConfigBtn.addEventListener("click", () => {
  const port = Number.parseInt(portInput.value, 10) || 3773;
  persistConfig(
    { ...currentConfig, port, token: tokenInput.value.trim() },
    "Saved local companion config.",
  );
});

addDomainBtn.addEventListener("click", () => {
  const domain = normalizeDomain(newDomainInput.value);
  if (!domain || !domain.includes(".")) {
    setStatus("Enter a valid domain such as substack.com.", "err");
    return;
  }
  newDomainInput.value = "";
  const nextAllowlist = [...new Set([...(currentConfig.allowlist || []), domain])];
  persistConfig({ ...currentConfig, allowlist: nextAllowlist }, `Added ${domain}`);
});

saveNowBtn.addEventListener("click", () => {
  setStatus("Saving page to localhost Elements…");
  chrome.runtime.sendMessage({ type: "saveCurrentTab" }, (response) => {
    if (response?.ok) {
      setStatus(
        response.deduplicated
          ? "Already saved in your local Sparks inbox."
          : "Saved to local Sparks inbox.",
        "ok",
      );
    } else {
      setStatus(response?.error || "Could not save page.", "err");
    }
  });
});

chrome.runtime.sendMessage({ type: "getState" }, (response) => {
  if (response?.ok && response.config) {
    currentConfig = response.config;
  }
  render();
});
