// Target 2: packages/shared/src/markdownChunks.ts (splitMarkdown hot path; footnote/definition dedupe untouched).
import { chunkCorpus, type ChunkItem } from "./corpus.ts";
import { main } from "./harness.ts";

await main<ChunkItem>({
  target: "markdownChunks",
  exports: {
    LARGE_MARKDOWN_CHUNK_MAX_CHARS: -1,
    markdownFlowLineLookup: 1,
    splitMarkdown: 1,
    joinMarkdownChunks: 1,
    withMarkdownDefinitions: 2,
    prepareMarkdownChunk: 4,
    buildMarkdownFootnotesSection: 2,
    findFootnoteRefChunkIndex: 3,
  },
  corpus: chunkCorpus,
  run: (m, item) => m.splitMarkdown(item.text, item.targetChars, { math: item.math }),
});
