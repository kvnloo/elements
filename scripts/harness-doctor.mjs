#!/usr/bin/env node
/**
 * Check/register Studio harnesses (Hermes, Pi, OMP, RLM) in settings.json; backs up before --apply.
 * Never prints secrets (reads only driver, enabled, and binary fields).
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const { values } = NodeUtil.parseArgs({
  options: {
    settings: {
      type: "string",
      default: NodePath.join(NodeOS.homedir(), ".t3", "userdata", "settings.json"),
    },
    "hermes-url": { type: "string", default: "http://127.0.0.1:9119" },
    apply: { type: "boolean", default: false },
  },
});

function which(bin) {
  const found = NodeChildProcess.spawnSync("which", [bin], { encoding: "utf8" });
  return found.status === 0 ? found.stdout.trim() : null;
}

/** One entry per harness: how to detect it and the provider instance that surfaces it. */
const HARNESSES = [
  {
    id: "hermes",
    bin: "hermes",
    buildInstance: (binPath) => ({
      driver: "hermes",
      displayName: "Hermes",
      enabled: true,
      config: { enabled: true, binaryPath: binPath },
    }),
    matches: (entry) => entry.driver === "hermes",
  },
  {
    id: "pi",
    bin: "pi",
    buildInstance: (binPath) => ({
      driver: "pi",
      displayName: "Pi",
      enabled: true,
      config: { enabled: true, binaryPath: binPath },
    }),
    matches: (entry) => entry.driver === "pi",
  },
  {
    id: "omp",
    bin: "omp",
    // oh-my-pi speaks ACP over stdio via `omp acp`.
    buildInstance: (binPath) => ({
      driver: "acpRegistry",
      displayName: "OMP",
      enabled: true,
      config: {
        source: "local",
        enabled: true,
        agentId: "omp",
        commandPath: binPath,
        commandArgs: ["acp"],
      },
    }),
    matches: (entry) => entry.driver === "acpRegistry" && entry.config?.agentId === "omp",
  },
  {
    id: "rlm",
    bin: "nano-rlm",
    // PrimeIntellect-ai/nano-rlm is a training harness, not an interactive coding CLI; detection only.
    buildInstance: null,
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

if (!NodeFS.existsSync(values.settings)) {
  console.error(`settings not found: ${values.settings}`);
  process.exit(2);
}
const settings = JSON.parse(NodeFS.readFileSync(values.settings, "utf8"));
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
  if (path && harness.buildInstance && state === "absent") {
    missing += 1;
    additions[harness.id] = harness.buildInstance(path);
  }
  console.log(
    `${harness.id.padEnd(7)} binary=${path ?? "not installed"}  instance=${state}${
      configured ? ` (${configured[0]})` : ""
    }${path && !harness.buildInstance ? "  (no server driver yet)" : ""}`,
  );
}
console.log(`hermes bridge ${values["hermes-url"]}: ${await hermesBridge(values["hermes-url"])}`);

if (missing === 0) {
  console.log("nothing to add");
} else if (!values.apply) {
  console.log(`${missing} instance(s) can be added: rerun with --apply (backs up settings first)`);
} else {
  const backup = `${values.settings}.bak-harness-doctor-${new Date().toISOString().slice(0, 10)}`;
  NodeFS.copyFileSync(values.settings, backup);
  settings.providerInstances = { ...instances, ...additions };
  NodeFS.writeFileSync(values.settings, `${JSON.stringify(settings, null, 2)}\n`);
  console.log(`added ${Object.keys(additions).join(", ")}; backup ${backup}`);
  console.log("restart the t3 server to pick them up");
}
