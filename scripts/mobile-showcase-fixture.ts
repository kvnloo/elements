// @effect-diagnostics nodeBuiltinImport:off - Host-side fixture for the S22+ conformance matrix.
/**
 * Prints `{"ports":[...],"pairingUrls":[...]}` for surface-matrix.py --pair, then stays alive.
 * Usage: node scripts/mobile-showcase-fixture.ts <rootDir>
 */
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line t3code/namespace-node-imports -- the namespace object has no `.on`; signal handlers live on the default export.
import NodeProcess from "node:process";

import {
  buildShowcasePairingUrl,
  encodeAndroidPairingUrls,
  issuePairingCredential,
  startShowcaseEnvironments,
} from "./mobile-showcase.ts";

const rootDir = NodeProcess.argv[2];
if (!rootDir) throw new Error("usage: mobile-showcase-fixture.ts <rootDir>");
await NodeFSP.mkdir(rootDir, { recursive: true });
const children: Array<{ kill: () => boolean }> = [];
const environments = await startShowcaseEnvironments(rootDir, (child) => children.push(child));
const pairingUrls = await Promise.all(
  environments.map(async (environment) =>
    buildShowcasePairingUrl(
      "127.0.0.1",
      environment.port,
      await issuePairingCredential(environment.baseDir),
    ),
  ),
);
NodeProcess.stdout.write(
  `${JSON.stringify({
    ports: environments.map((environment) => environment.port),
    pairingUrls,
    extra: encodeAndroidPairingUrls(pairingUrls),
  })}\n`,
);
const stop = () => {
  for (const child of children) child.kill();
  NodeProcess.exit(0);
};
NodeProcess.on("SIGTERM", stop);
NodeProcess.on("SIGINT", stop);
// @effect-diagnostics-next-line globalTimers:off - a plain timer is the keep-alive for this standalone CLI script.
setInterval(() => {}, 60_000);
