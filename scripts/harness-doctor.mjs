#!/usr/bin/env node
/**
 * Studio harness check/setup. Reports which agent harnesses (Hermes, Pi, OMP, RLM) are installed
 * and whether the t3 server has a provider instance for each, which is what the mobile model
 * picker lists. `--apply` adds the missing instances to settings.json after writing a backup.
 *
 *   node scripts/harness-doctor.mjs [--settings ~/.t3/userdata/settings.json] [--apply]
 *
 * Prints no secrets: it only reads driver/enabled/binary fields and never echoes env or tokens.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    settings: { type: "string", default: join(homedir(), ".t3", "userdata", "settings.json") },
    "hermes-url": { type: "string", default: "http://127.0.0.1:9119" },
    apply: { type: "boolean", default: false },
  },
});

function which(bin) {
  const found = spawnSync("which", [bin], { encoding: "utf8" });
  return found.status === 0 ? found.stdout.trim() : null;
}

/** One entry per harness: how to detect it and the provider instance that surfaces it. */
const HARNESSES = [
  {
    id: "hermes",
    bin: "hermes",
    instance: { driver: "hermes", displayName: "Hermes", enabled: true, config: {} },
    matches: (entry) => entry.driver === "hermes",
  },
  {
    id: "pi",
    bin: "pi",
    instance: { driver: "pi", displayName: "Pi", enabled: true, config: { binaryPath: "pi" } },
    matches: (entry) => entry.driver === "pi",
  },
  {
    id: "omp",
    bin: "omp",
    // oh-my-pi speaks ACP over stdio via `omp acp`.
    instance: {
      driver: "acpRegistry",
      displayName: "OMP",
      enabled: true,
      config: { source: "local", agentId: "omp", commandPath: "omp", commandArgs: ["acp"] },
    },
    matches: (entry) => entry.driver === "acpRegistry" && entry.config?.agentId === "omp",
  },
  {
    id: "rlm",
    bin: "nano-rlm",
    // No server driver exists yet; detection only.
    instance: null,
    matches: () => false,
  },
];

async function hermesBridge(url) {
  try {
    const response = await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) return `HTTP ${response.status}`;
    const body = await response.json();
    return `ok v${body.version ?? "?"} gateway=${body.gateway_state ?? "?"}`;
  } catch (error) {
    return `unreachable (${error instanceof Error ? error.name : "error"})`;
  }
}

if (!existsSync(values.settings)) {
  console.error(`settings not found: ${values.settings}`);
  process.exit(2);
}
const settings = JSON.parse(readFileSync(values.settings, "utf8"));
const instances = settings.providerInstances ?? {};
const entries = Object.entries(instances);

let missing = 0;
const additions = {};
for (const harness of HARNESSES) {
  const path = which(harness.bin);
  const configured = entries.find(([, entry]) => harness.matches(entry));
  const state = configured
    ? configured[1].enabled === false
      ? "disabled"
      : "configured"
    : "absent";
  if (path && harness.instance && state === "absent") {
    missing += 1;
    additions[harness.id] = harness.instance;
  }
  console.log(
    `${harness.id.padEnd(7)} binary=${path ?? "not installed"}  instance=${state}${
      configured ? ` (${configured[0]})` : ""
    }${path && !harness.instance ? "  (no server driver yet)" : ""}`,
  );
}
console.log(`hermes bridge ${values["hermes-url"]}: ${await hermesBridge(values["hermes-url"])}`);

if (missing === 0) {
  console.log("nothing to add");
} else if (!values.apply) {
  console.log(`${missing} instance(s) can be added: rerun with --apply (backs up settings first)`);
} else {
  const backup = `${values.settings}.bak-harness-doctor-${new Date().toISOString().slice(0, 10)}`;
  copyFileSync(values.settings, backup);
  settings.providerInstances = { ...instances, ...additions };
  writeFileSync(values.settings, `${JSON.stringify(settings, null, 2)}\n`);
  console.log(`added ${Object.keys(additions).join(", ")}; backup ${backup}`);
  console.log("restart the t3 server to pick them up");
}
