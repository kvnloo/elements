// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { assert, describe, it } from "@effect/vitest";
import { SparksExcludeResult, SparksIngestResult, SparksListResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as SparksService from "./SparksService.ts";
import {
  COMPANION_TOKEN_NAME,
  SPARKS_DIR_NAME,
  appendCapturedSpark,
  ensureCompanionToken,
  isSafeSparkUrl,
  loadSparksSnapshot,
  readPassportSummary,
  sanitizeSparkUrl,
  setSparkExcluded,
  verifyCompanionTokenValue,
} from "./sparksState.ts";

const decodeListResult = Schema.decodeUnknownSync(SparksListResult);
const decodeExcludeResult = Schema.decodeUnknownSync(SparksExcludeResult);
const decodeIngestResult = Schema.decodeUnknownSync(SparksIngestResult);

function withTempDir<A>(fn: (dir: string) => A): A {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-sparks-test-"));
  try {
    return fn(dir);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}

describe("sparksState", () => {
  it("handles missing stores gracefully without throwing", () =>
    withTempDir((dir) => {
      const result = loadSparksSnapshot(
        {
          baseDir: NodePath.join(dir, "base"),
          homeDir: NodePath.join(dir, "missing-home"),
          tasteDirs: [NodePath.join(dir, "missing-taste")],
          ghPath: NodePath.join(dir, "missing-gh.json"),
          agentsViewDbPath: NodePath.join(dir, "missing-agentsview.db"),
          passportPath: NodePath.join(dir, "missing-passport.md"),
          companionPort: 3773,
        },
        { nowMs: 1_765_000_000_000 },
      );

      decodeListResult(result);
      assert.equal(result.availability, "empty");
      assert.deepStrictEqual(result.sparks, []);
      assert.isNull(result.passportSummary);
      assert.equal(result.companionEndpointHint, "http://127.0.0.1:3773/api/local/sparks/capture");
    }));

  it("strips tracking params and blocks localhost, private IPs, and secret-bearing URLs", () => {
    assert.equal(
      sanitizeSparkUrl(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_source=x&fbclid=abc123&si=xyz",
      ),
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    );

    const blocked = [
      "http://localhost:3773/ws",
      "http://127.0.0.1:8080/admin",
      "http://169.254.169.254/latest/meta-data",
      "https://example.com/callback?token=secret123",
      "https://example.com/api?api_key=abc",
      "https://example.com/login?auth=xyz",
      "https://example.com/reset?password=123",
      "https://example.com/vault?secret=1",
      "https://user:pass@example.com/private",
      "javascript:alert(1)",
    ];
    for (const url of blocked) {
      assert.isFalse(isSafeSparkUrl(url), `expected ${url} to be blocked`);
      assert.isNull(sanitizeSparkUrl(url));
    }
  });

  it("projects captured JSONL, taste-atlas, gh.json, AgentsView SQLite, and PASSPORT.md cleanly", () =>
    withTempDir((dir) => {
      const baseDir = NodePath.join(dir, "base");
      const tasteDir = NodePath.join(dir, "taste-atlas");
      const ghPath = NodePath.join(dir, "gh.json");
      const agentsDbPath = NodePath.join(dir, "sessions.db");
      const passportPath = NodePath.join(dir, "PASSPORT.md");

      NodeFS.mkdirSync(tasteDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(tasteDir, "bookmarks.atlas.json"),
        JSON.stringify({
          source: "x",
          items: [
            {
              id: "199999999",
              url: "https://x.com/karpathy/status/199999999",
              author: "karpathy",
              text: "Micro-sandboxed agents with clean composable primitives.",
              date: "2026-12-06",
              technique: "agent-architecture",
            },
          ],
        }),
      );
      NodeFS.writeFileSync(
        NodePath.join(tasteDir, "history.atlas.json"),
        JSON.stringify({
          kind: "taste-atlas.history.v1",
          items: [
            {
              id: "yt-1",
              source: "youtube",
              title: "Designing Tactile Mobile Interfaces",
              url: "https://www.youtube.com/watch?v=abcdefghijk&si=stripme",
              author: "DesignCraft",
              date: "2026-12-05",
              duration: "14:22",
            },
          ],
        }),
      );
      NodeFS.writeFileSync(
        NodePath.join(tasteDir, "links.atlas.json"),
        JSON.stringify({
          kind: "taste-atlas.links.v1",
          items: [
            {
              id: "web-1",
              layer: "web",
              url: "https://arxiv.org/abs/2501.01234?utm_medium=social",
              title: "Verified Execution Sandboxes",
              author: "Research",
              date: "2026-12-04",
            },
          ],
        }),
      );

      NodeFS.writeFileSync(
        ghPath,
        JSON.stringify({
          prs: [
            {
              number: 135,
              title: "Elements Island and One UI live blur",
              state: "open",
              createdAt: "2026-12-07T06:28:51Z",
              repository: { name: "elements", nameWithOwner: "kvnloo/elements" },
              url: "https://github.com/kvnloo/elements/pull/135",
              body: "## Summary\nLive glass surface and security posture HUD.",
            },
          ],
          issues: [],
          repos: [],
        }),
      );

      const db = new NodeSqlite.DatabaseSync(agentsDbPath);
      db.exec(`
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          project TEXT NOT NULL,
          display_name TEXT,
          first_message TEXT,
          started_at TEXT,
          ended_at TEXT,
          deleted_at TEXT
        );
        CREATE TABLE messages (
          id INTEGER PRIMARY KEY,
          session_id TEXT NOT NULL,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          timestamp TEXT
        );
      `);
      db.prepare(
        `INSERT INTO sessions (id, project, display_name, first_message, started_at, ended_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      ).run(
        "sess-1",
        "elements",
        "Shader glass study",
        "Check this out",
        "2026-12-07T05:00:00Z",
        "2026-12-07T06:00:00Z",
      );
      db.prepare(
        `INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, 'user', ?, ?)`,
      ).run(
        "sess-1",
        "Look at https://news.ycombinator.com/item?id=42000001 and ignore http://localhost:3773/secret and https://evil.test/?token=leaked123",
        "2026-12-07T05:30:00Z",
      );
      db.close();

      NodeFS.writeFileSync(
        passportPath,
        [
          "# Kevin's AI Passport",
          "",
          "Generated 2026-12-03. 42 memories: 40 verbatim, 2 `[inferred]`.",
          "",
          "## Standing rules",
          "- Always verify fixes empirically. `[abc | src | 2026-12-01 | verbatim]`",
          "- Keep secrets encrypted at rest. `[def | src | 2026-12-02 | verbatim]`",
          "",
          "## Taste",
          "- “clean glass” — High-craft dark gold tactile surfaces with crisp motion. `[111 | omp/x#1 | 2026-12-01 | verbatim]`",
          "- “local path” — Files live in /Users/kvn/private/secret.key on 192.168.1.52. `[222 | omp/x#2 | 2026-12-01 | verbatim]`",
          "",
          "## Projects and goals",
          "- “elements” — Build Elements zero-trust local coding companion. `[333 | omp/x#3 | 2026-12-02 | verbatim]`",
        ].join("\n"),
      );

      const passport = readPassportSummary(passportPath);
      assert.isNotNull(passport);
      assert.equal(passport?.memoryCount, 42);
      assert.equal(passport?.tasteCount, 2);
      assert.equal(passport?.ruleCount, 2);
      assert.isAtLeast(passport?.topFocuses.length ?? 0, 2);
      // Private filesystem paths and LAN IPs are scrubbed from passport summaries.
      assert.isFalse(
        (passport?.topFocuses ?? []).some(
          (focus) => focus.includes("/Users/") || focus.includes("192.168.1.52"),
        ),
      );

      const token = ensureCompanionToken(baseDir);
      assert.match(token, /^[0-9a-f]{64}$/);
      assert.isTrue(verifyCompanionTokenValue(baseDir, token));
      assert.isFalse(verifyCompanionTokenValue(baseDir, "0".repeat(64)));
      if (NodePath.sep !== "\\") {
        const mode =
          NodeFS.statSync(NodePath.join(baseDir, SPARKS_DIR_NAME, COMPANION_TOKEN_NAME)).mode &
          0o777;
        assert.equal(mode, 0o600);
      }

      const firstIngest = appendCapturedSpark(
        baseDir,
        {
          source: "browser",
          title: "Cloudflare Sandboxes Deep Dive",
          url: "https://blog.cloudflare.com/sandboxes?utm_source=hn",
        },
        1_765_090_000_000,
        passport,
      );
      decodeIngestResult(firstIngest);
      assert.isFalse(firstIngest.deduplicated);
      assert.equal(firstIngest.spark.url, "https://blog.cloudflare.com/sandboxes");

      const secondIngest = appendCapturedSpark(
        baseDir,
        {
          source: "browser",
          title: "Cloudflare Sandboxes Deep Dive",
          url: "https://blog.cloudflare.com/sandboxes?fbclid=xyz",
        },
        1_765_090_001_000,
        passport,
      );
      assert.isTrue(secondIngest.deduplicated);
      assert.equal(secondIngest.spark.id, firstIngest.spark.id);

      const snapshot = loadSparksSnapshot(
        {
          baseDir,
          tasteDirs: [tasteDir],
          ghPath,
          agentsViewDbPath: agentsDbPath,
          passportPath,
          companionPort: 4123,
        },
        { nowMs: 1_765_090_005_000 },
      );
      decodeListResult(snapshot);

      assert.equal(snapshot.availability, "ready");
      assert.equal(
        snapshot.companionEndpointHint,
        "http://127.0.0.1:4123/api/local/sparks/capture",
      );
      assert.notInclude(JSON.stringify(snapshot), token);
      assert.notInclude(JSON.stringify(snapshot), "leaked123");
      assert.notInclude(JSON.stringify(snapshot), "localhost:3773");

      const urls = snapshot.sparks.map((spark) => spark.url);
      assert.include(urls, "https://blog.cloudflare.com/sandboxes");
      assert.include(urls, "https://github.com/kvnloo/elements/pull/135");
      assert.include(urls, "https://x.com/karpathy/status/199999999");
      assert.include(urls, "https://www.youtube.com/watch?v=abcdefghijk");
      assert.include(urls, "https://arxiv.org/abs/2501.01234");
      assert.include(urls, "https://news.ycombinator.com/item?id=42000001");

      // Every spark gets 2-3 passport-tailored prompt suggestions.
      for (const spark of snapshot.sparks) {
        assert.isAtLeast(spark.promptSuggestions.length, 2);
        assert.isAtMost(spark.promptSuggestions.length, 3);
      }

      // 1-tap exclusion persists and hides the spark unless includeExcluded is true.
      const excludedId = firstIngest.spark.id;
      assert.isTrue(setSparkExcluded(baseDir, excludedId, true));
      const afterExclude = loadSparksSnapshot(
        { baseDir, tasteDirs: [tasteDir], ghPath, agentsViewDbPath: agentsDbPath, passportPath },
        { nowMs: 1_765_090_010_000 },
      );
      assert.isFalse(afterExclude.sparks.some((spark) => spark.id === excludedId));

      const withExcluded = loadSparksSnapshot(
        { baseDir, tasteDirs: [tasteDir], ghPath, agentsViewDbPath: agentsDbPath, passportPath },
        { nowMs: 1_765_090_010_000, includeExcluded: true },
      );
      assert.isTrue(withExcluded.sparks.some((spark) => spark.id === excludedId));

      // Restoring an excluded spark makes it visible again.
      assert.isFalse(setSparkExcluded(baseDir, excludedId, false));
      const afterRestore = loadSparksSnapshot(
        { baseDir, tasteDirs: [tasteDir], ghPath, agentsViewDbPath: agentsDbPath, passportPath },
        { nowMs: 1_765_090_015_000 },
      );
      assert.isTrue(afterRestore.sparks.some((spark) => spark.id === excludedId));
    }));

  it.effect("SparksService supports list, ingest, exclude, and companion token verification", () =>
    Effect.gen(function* () {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-sparks-svc-"));
      try {
        const service = yield* SparksService.makeWithPaths({
          baseDir: dir,
          tasteDirs: [],
          ghPath: NodePath.join(dir, "none-gh.json"),
          agentsViewDbPath: NodePath.join(dir, "none.db"),
          passportPath: NodePath.join(dir, "none-passport.md"),
          companionPort: 3773,
        });

        const token = NodeFS.readFileSync(
          NodePath.join(dir, SPARKS_DIR_NAME, COMPANION_TOKEN_NAME),
          "utf8",
        ).trim();
        assert.isTrue(yield* service.verifyCompanionToken(token));
        assert.isFalse(yield* service.verifyCompanionToken("wrong-token"));

        const ingested = yield* service.ingest({
          source: "youtube",
          title: "Local-First Agent Architecture",
          url: "https://youtu.be/dQw4w9WgXcQ?si=tracker",
        });
        decodeIngestResult(ingested);
        assert.equal(ingested.spark.mediaKind, "video");
        assert.equal(
          ingested.spark.thumbnailUrl,
          "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        );

        const listed = yield* service.list({ sources: ["youtube"] });
        decodeListResult(listed);
        assert.equal(listed.sparks.length, 1);
        assert.equal(listed.sparks[0]?.id, ingested.spark.id);

        const excluded = yield* service.exclude({ sparkId: ingested.spark.id });
        decodeExcludeResult(excluded);
        assert.isTrue(excluded.excluded);

        const afterExclude = yield* service.list({});
        assert.equal(afterExclude.sparks.length, 0);
      } finally {
        NodeFS.rmSync(dir, { recursive: true, force: true });
      }
    }),
  );
});
