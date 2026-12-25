// @effect-diagnostics nodeBuiltinImport:off - the test builds real helper processes and directories
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

import { DirectoryReadError, ReaddirIsolation } from "./IsolatedReaddir.ts";

let root: string;
let isolation: ReaddirIsolation | undefined;

beforeEach(() => {
  root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-isolated-readdir-"));
});
afterEach(() => {
  isolation?.close();
  isolation = undefined;
  NodeFS.rmSync(root, { recursive: true, force: true });
});

const realHelper = () => ({ executablePath: process.execPath, isExecutable: false });

/** An "executable" that accepts requests and never answers: a listing stuck in the kernel. */
const stuckHelper = () => {
  const script = NodePath.join(root, "stuck-helper.sh");
  NodeFS.writeFileSync(script, "#!/bin/sh\nexec sleep 3600\n", { mode: 0o755 });
  return { executablePath: script, isExecutable: true };
};

it("lists a directory through a real helper process, with file types", async () => {
  NodeFS.mkdirSync(NodePath.join(root, "dir"));
  NodeFS.writeFileSync(NodePath.join(root, "file.txt"), "x");
  NodeFS.symlinkSync(NodePath.join(root, "file.txt"), NodePath.join(root, "link"));
  isolation = new ReaddirIsolation(realHelper());
  const entries = await isolation.readdir(root);
  const byName = Object.fromEntries(entries.map((entry) => [entry.name, entry]));
  expect(Object.keys(byName).toSorted()).toEqual(["dir", "file.txt", "link"]);
  expect(byName.dir?.isDirectory()).toBe(true);
  expect(byName["file.txt"]?.isFile()).toBe(true);
  expect(byName.link?.isSymbolicLink()).toBe(true);
  expect(await isolation.readdirRecursive(root)).toContain("file.txt");
});

it("reports a missing directory with its error code", async () => {
  isolation = new ReaddirIsolation(realHelper());
  await expect(isolation.readdir(NodePath.join(root, "missing"))).rejects.toMatchObject({
    code: "ENOENT",
    stuck: false,
  });
});

it("a listing that never returns costs only its helper: the caller gets an error and the helper is killed", async () => {
  isolation = new ReaddirIsolation(stuckHelper(), { reapAfterMs: 150, helperCount: 2 });
  const outcomes = await Promise.allSettled(
    Array.from({ length: 6 }, (_, index) => isolation!.readdir(`/never/${index}`)),
  );
  for (const outcome of outcomes) {
    expect(outcome.status).toBe("rejected");
    const reason = (outcome as PromiseRejectedResult).reason as DirectoryReadError;
    expect(reason).toBeInstanceOf(DirectoryReadError);
    expect(reason.code).toBe("ETIMEDOUT");
    expect(reason.stuck).toBe(true);
  }
});

it("the server's own file system stays responsive while listings are stuck", async () => {
  isolation = new ReaddirIsolation(stuckHelper(), { reapAfterMs: 60_000, helperCount: 4 });
  const stuck = Array.from({ length: 8 }, (_, index) =>
    isolation!.readdir(`/never/${index}`).catch(() => undefined),
  );
  const file = NodePath.join(root, "probe.txt");
  NodeFS.writeFileSync(file, "ok");
  // Eight listings are in flight; with in-process readdir they would hold all four libuv threads.
  for (let round = 0; round < 20; round++) {
    expect(await NodeFS.promises.readFile(file, "utf8")).toBe("ok");
  }
  expect(isolation.stats().live).toBe(4);
  isolation.close();
  await Promise.all(stuck);
});

it("refuses listings once closed", async () => {
  isolation = new ReaddirIsolation(realHelper());
  isolation.close();
  await expect(isolation.readdir(root)).rejects.toMatchObject({ code: undefined, stuck: false });
});
