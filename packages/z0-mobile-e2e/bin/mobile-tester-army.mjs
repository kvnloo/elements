#!/usr/bin/env node
/** Mobile E2E Tester Army & Frame-by-Frame UX Hill-Climb Runner. */

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeURL from "node:url";

import { runDesignSystemAudit } from "../src/designSystemAudit.ts";
import { evaluateFrameBudget, parseGfxInfoFrameStats } from "../src/frameBudget.ts";
import { buildMobileAuditReceipt } from "../src/mobileAudit.ts";
import { runPlatformParityAudit } from "../src/platformParityAudit.ts";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const pkgRoot = NodePath.resolve(here, "..");
const repoRoot = NodePath.resolve(pkgRoot, "..", "..");

function parseArgs(argv) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key?.startsWith("--")) continue;
    const eq = key.indexOf("=");
    if (eq !== -1) {
      args.set(key.slice(2, eq), key.slice(eq + 1));
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args.set(key.slice(2), next);
        i += 1;
      } else {
        args.set(key.slice(2), "true");
      }
    }
  }
  return args;
}

function readGitState() {
  try {
    const gitSha = NodeChildProcess.execSync("git rev-parse HEAD", {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();
    const status = NodeChildProcess.execSync("git status --porcelain", {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();
    return { gitSha, dirty: status.length > 0 };
  } catch {
    return { gitSha: "unknown", dirty: true };
  }
}

function main() {
  const args = parseArgs(NodeProcess.argv.slice(2));
  const mode = args.get("mode") === "device" ? "device" : "ci";
  const outPath = args.get("out");
  const serial = args.get("serial");
  const pkgName = args.get("package") ?? "com.t3tools.t3code.z0live";
  const displayId = args.get("display");
  const allowDisplayZero = args.get("allow-display-zero-unsafe") === "true";

  const journeysRaw = JSON.parse(
    NodeFS.readFileSync(NodePath.join(pkgRoot, "mobile-journeys.json"), "utf8"),
  );
  const journeyCount = Array.isArray(journeysRaw.journeys) ? journeysRaw.journeys.length : 0;
  const designSystem = runDesignSystemAudit(repoRoot);
  const platformParity = runPlatformParityAudit(repoRoot);
  const { gitSha, dirty } = readGitState();

  let frameBudget = null;
  if (mode === "device") {
    if (!serial) {
      console.error("Error: --mode device requires --serial <adb-serial>");
      NodeProcess.exit(2);
    }
    if (displayId === "0" && !allowDisplayZero) {
      console.error(
        "Refusing Display 0 on physical phone (focus-safety policy). Pass virtual display ID or --allow-display-zero-unsafe if explicitly authorized.",
      );
      NodeProcess.exit(2);
    }
    const rawStats = NodeChildProcess.execSync(
      `adb -s ${serial} shell dumpsys gfxinfo ${pkgName} framestats`,
      { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
    );
    const durations = parseGfxInfoFrameStats(rawStats);
    frameBudget = evaluateFrameBudget(durations);
  }

  const receipt = buildMobileAuditReceipt({
    mode,
    gitSha,
    dirty,
    journeyCount,
    designSystem,
    platformParity,
    frameBudget,
  });

  const serialized = `${JSON.stringify(receipt, null, 2)}\n`;
  if (outPath) {
    NodeFS.mkdirSync(NodePath.dirname(outPath), { recursive: true });
    NodeFS.writeFileSync(outPath, serialized, "utf8");
  }
  NodeProcess.stdout.write(serialized);
  NodeProcess.exit(receipt.decision === "KEEP" ? 0 : 1);
}

main();
