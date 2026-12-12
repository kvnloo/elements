// @effect-diagnostics nodeBuiltinImport:off globalDate:off - Host-side fixture for the S22+ conformance matrix.
/**
 * Showcase Recent Sparks. A fresh showcase environment has no `<baseDir>/sparks/captured.jsonl`, so
 * Home rendered the empty "Connect your history..." state and the R32 P0-2 markdown stripping in
 * Recent Sparks could never be checked on a device. These sparks deliberately carry markdown/code in
 * titles and snippets so the recapture exercises `sanitizeSparkText`.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

export interface ShowcaseSparkSeed {
  readonly id: string;
  readonly source: "x" | "youtube" | "github" | "browser" | "agent" | "web";
  readonly mediaKind: "post" | "video" | "repo" | "bookmark" | "note" | "link";
  readonly title: string;
  readonly snippet: string;
  readonly url: string;
  readonly author: string | null;
  readonly tags: ReadonlyArray<string>;
}

export const SHOWCASE_SPARKS: ReadonlyArray<ShowcaseSparkSeed> = [
  {
    id: "showcase-spark-1",
    source: "github",
    mediaKind: "repo",
    title: "**kvnloo/elements** — `staging` release notes",
    snippet:
      "## What changed\n- **Faster** worktree checkout via [the cache](https://example.com/cache)\n- `Z0MotionGate` settles in 300ms\n```ts\nconst x = 1;\n```",
    url: "https://github.com/kvnloo/elements",
    author: "kvnloo",
    tags: ["git", "release"],
  },
  {
    id: "showcase-spark-2",
    source: "x",
    mediaKind: "post",
    title: "> Thread on _agent-native_ mobile UIs",
    snippet:
      "1. Ship **small** diffs\n2. Verify on device\n![chart](https://example.com/c.png) Details inside.",
    url: "https://x.com/example/status/1",
    author: "example",
    tags: ["design"],
  },
  {
    id: "showcase-spark-3",
    source: "youtube",
    mediaKind: "video",
    title: "### Building a **calm** home screen",
    snippet: "A walkthrough of `ThreadCardSwipe` and [swipe receipts](https://example.com/r).",
    url: "https://www.youtube.com/watch?v=showcase",
    author: "Calm UI",
    tags: ["ui"],
  },
  {
    id: "showcase-spark-4",
    source: "browser",
    mediaKind: "bookmark",
    title: "Hermes memory — ~~old~~ new passport model",
    snippet: "---\n* Passport-grounded prompts\n* Taste atlas **sync**",
    url: "https://example.com/hermes-memory",
    author: null,
    tags: ["hermes"],
  },
];

export function buildShowcaseSparkLines(now: number): ReadonlyArray<string> {
  return SHOWCASE_SPARKS.map((spark, index) =>
    JSON.stringify({
      id: spark.id,
      source: spark.source,
      mediaKind: spark.mediaKind,
      title: spark.title,
      snippet: spark.snippet,
      url: spark.url,
      author: spark.author,
      thumbnailUrl: null,
      durationLabel: null,
      interactedAt: new Date(now - (index + 1) * 3_600_000).toISOString(),
      tags: spark.tags,
      promptSuggestions: [],
      privacyTier: "T1",
    }),
  );
}

/** Writes `<baseDir>/sparks/captured.jsonl`, the file the server reads for `sparks.list`. */
export async function seedShowcaseSparks(baseDir: string, now: number): Promise<string> {
  const dir = NodePath.join(baseDir, "sparks");
  await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = NodePath.join(dir, "captured.jsonl");
  await NodeFSP.writeFile(file, `${buildShowcaseSparkLines(now).join("\n")}\n`, { mode: 0o600 });
  return file;
}
