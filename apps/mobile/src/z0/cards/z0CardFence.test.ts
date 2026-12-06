import { describe, expect, it } from "vite-plus/test";

import { splitZ0CardFences } from "./z0CardFence";

const card = { schema: "taku.feed-card/1", id: "c1", kind: "metric", body: {} };
const fence = (json: string) => "```z0_card\n" + json + "\n```";

describe("splitZ0CardFences", () => {
  it("leaves plain markdown untouched", () => {
    const md = "hello\n\n```ts\nconst a = 1;\n```\n";
    expect(splitZ0CardFences(md)).toEqual([{ kind: "markdown", markdown: md, sourceOffset: 0 }]);
  });

  it("splits text, card, text", () => {
    const md = `before\n${fence(JSON.stringify(card))}\nafter`;
    const segments = splitZ0CardFences(md);
    expect(segments.map((s) => s.kind)).toEqual(["markdown", "z0-card", "markdown"]);
    expect(segments[1]).toMatchObject({ kind: "z0-card", raw: card });
  });

  it("keeps an invalid JSON fence as markdown", () => {
    const md = fence("{not json");
    expect(splitZ0CardFences(md)).toEqual([{ kind: "markdown", markdown: md, sourceOffset: 0 }]);
  });

  it("handles two cards back to back", () => {
    const md = `${fence(JSON.stringify(card))}\n${fence(JSON.stringify({ ...card, id: "c2" }))}`;
    expect(splitZ0CardFences(md).filter((s) => s.kind === "z0-card")).toHaveLength(2);
  });
});
