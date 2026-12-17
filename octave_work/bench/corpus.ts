// Octave-X corpus for pingdotgg/t3code packages/shared hot paths.
// Deterministic, seeded, multi-cluster workloads in four disjoint splits (train/val/cert/sealed).
// item_id = `${split}.${arch}.${k}`; group_id = `${split}.${arch}` (one cluster per workload archetype).
// Content is seeded by (target, split, arch, k), so splits never share text; run_octave.py selftest
// re-checks that with content hashes (verify_disjoint covers ids and groups).

export type Split = "train" | "val" | "cert" | "sealed";
export const SPLITS: readonly Split[] = ["train", "val", "cert", "sealed"];
export const ITEMS_PER_ARCH = 3;

export interface ThreadMessage {
  readonly kind: "message" | "plan";
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly streaming: boolean;
  readonly windowsDrivePaths?: boolean;
}
export interface ThreadItem {
  readonly item_id: string;
  readonly group_id: string;
  readonly messages: readonly ThreadMessage[];
}
export interface ChunkItem {
  readonly item_id: string;
  readonly group_id: string;
  readonly text: string;
  readonly targetChars: number;
  readonly math: boolean;
}

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
export function rng(seed: string): () => number {
  let a = fnv(seed) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = (
  "agent thread render chunk parser token stream window socket buffer layout cursor commit branch " +
  "worktree sandbox session provider message context search index segment marker footer header " +
  "latency budget cache fallback retry policy schema contract adapter runtime bundle module import " +
  "export signature review patch hunk diff merge rebase status pending settled stable verify proof " +
  "metric sample median baseline champion candidate cluster archive island island quick slow steady"
).split(" ");
const CJK = ["検索", "表示", "線程", "訊息", "コード", "변경", "문서", "数学", "模型", "日志"];
const DIRS = ["apps/web/src", "apps/server/src", "packages/shared/src", "packages/contracts/src", "scripts", "docs"];
const FILES = ["index.ts", "threadFindText.ts", "markdownChunks.ts", "ChatMarkdown.tsx", "routes.ts", "README.md", "config.json", "server.ts", "utils.ts"];
const LANGS = ["ts", "tsx", "js", "json", "bash", "diff", "python", "rust", "go", ""];

class Gen {
  readonly r: () => number;
  constructor(r: () => number) { this.r = r; }
  int(n: number): number { return Math.floor(this.r() * n); }
  pick<T>(xs: readonly T[]): T { return xs[this.int(xs.length)]!; }
  words(n: number, cjk = 0): string {
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(this.r() < cjk ? this.pick(CJK) : this.pick(WORDS));
    return out.join(" ");
  }
  sentence(n = 8 + this.int(10), cjk = 0): string {
    const w = this.words(n, cjk);
    return w[0]!.toUpperCase() + w.slice(1) + ".";
  }
  path(): string { return `${this.pick(DIRS)}/${this.pick(FILES)}`; }
  absPath(): string { return `/repo/project/${this.path()}`; }
  code(lines: number, lang = this.pick(LANGS)): string {
    const body: string[] = [];
    for (let i = 0; i < lines; i++) {
      body.push(`${"  ".repeat(this.int(3))}const ${this.pick(WORDS)}${i} = ${this.pick(WORDS)}(${this.int(100)}); // ${this.words(3)}`);
    }
    return "```" + lang + "\n" + body.join("\n") + "\n```";
  }
  link(): string {
    switch (this.int(5)) {
      case 0: return `[${this.path()}](${this.absPath()}:${1 + this.int(300)})`;
      case 1: return `[${this.words(2)}](https://example.com/${this.pick(WORDS)}/${this.int(1000)})`;
      case 2: return `\`${this.path()}\``;
      case 3: return `[${this.pick(FILES)}](${this.path()}#L${1 + this.int(90)})`;
      default: return `<https://docs.example.org/${this.pick(WORDS)}>`;
    }
  }
  inline(): string {
    const parts = [this.words(4 + this.int(6))];
    if (this.r() < 0.6) parts.push(this.link());
    if (this.r() < 0.5) parts.push("`" + this.pick(WORDS) + "()`");
    if (this.r() < 0.3) parts.push(`**${this.words(2)}**`);
    if (this.r() < 0.2) parts.push(`_${this.words(2)}_`);
    parts.push(this.words(3 + this.int(5)) + ".");
    return parts.join(" ");
  }
  list(n: number, ordered = this.r() < 0.4): string {
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      out.push(`${ordered ? `${i + 1}.` : "-"} ${this.inline()}`);
      if (this.r() < 0.3) out.push(`   ${ordered ? "-" : "  -"} ${this.inline()}`);
    }
    return out.join("\n");
  }
  table(rows: number): string {
    const out = ["| file | change | lines |", "| --- | :--- | ---: |"];
    for (let i = 0; i < rows; i++) out.push(`| \`${this.path()}\` | ${this.words(3)} | ${this.int(400)} |`);
    return out.join("\n");
  }
  diff(lines: number): string {
    const out = [`diff --git a/${this.path()} b/${this.path()}`, "--- a/x", "+++ b/x", `@@ -${this.int(90)},7 +${this.int(90)},9 @@`];
    for (let i = 0; i < lines; i++) out.push(`${this.pick(["+", "-", " "])} ${this.words(4 + this.int(5))}`);
    return "```diff\n" + out.join("\n") + "\n```";
  }
  log(lines: number): string {
    const out: string[] = [];
    for (let i = 0; i < lines; i++) {
      out.push(`2026-12-1${this.int(9)}T0${this.int(9)}:${10 + this.int(49)}:${10 + this.int(49)}Z ${this.pick(["INFO", "WARN", "ERROR", "DEBUG"])} ${this.path()}:${this.int(400)} ${this.words(5)}`);
    }
    return out.join("\n");
  }
}

// ----------------------------------------------------------------------------------- threadFindText
const THREAD_ARCHES = ["rich", "fences", "userplain", "usermd", "plan", "difflog", "edge", "filelinks"] as const;

function threadMessages(arch: (typeof THREAD_ARCHES)[number], g: Gen): ThreadMessage[] {
  const a = (text: string, windowsDrivePaths?: boolean): ThreadMessage => ({ kind: "message", role: "assistant", text, streaming: false, windowsDrivePaths });
  const u = (text: string): ThreadMessage => ({ kind: "message", role: "user", text, streaming: false });
  const out: ThreadMessage[] = [];
  switch (arch) {
    case "rich":
      for (let i = 0; i < 2; i++) {
        out.push(a([`## ${g.words(3)}`, g.inline() + " " + g.inline(), g.list(3 + g.int(4)), `> ${g.inline()}`, `### ${g.words(2)}`, g.inline(), g.list(2)].join("\n\n")));
      }
      break;
    case "fences":
      for (let i = 0; i < 2; i++) {
        out.push(a([g.inline(), g.code(6 + g.int(10)), g.table(3 + g.int(5)), "$$\n" + `x_{${g.int(9)}} = \\frac{${g.int(9)}}{${1 + g.int(9)}}` + "\n$$", `Inline math $a^${g.int(5)}$ and ${g.inline()}`, g.code(4)].join("\n\n")));
      }
      break;
    case "userplain":
      for (let i = 0; i < 20; i++) out.push(u(g.sentence(4 + g.int(12)) + (g.r() < 0.3 ? "\n" + g.sentence(5) : "")));
      break;
    case "usermd":
      for (let i = 0; i < 4; i++) {
        out.push(u([`Can you fix ${g.link()} and ${g.link()}?`, g.list(2 + g.int(3)), `Use $${g.pick(["review", "deploy", "test"])} then ${g.words(4)}.`, g.r() < 0.4 ? g.code(3) : g.inline()].join("\n\n")));
      }
      break;
    case "plan":
      for (let i = 0; i < 2; i++) {
        out.push({ kind: "plan", role: "assistant", streaming: false, text: [`# Plan: ${g.words(3)}`, `## Summary`, g.inline(), `## Steps`, g.list(4 + g.int(4), true), `## Files`, g.list(3), `## Risks`, g.inline()].join("\n\n") });
      }
      break;
    case "difflog":
      for (let i = 0; i < 2; i++) out.push(a([g.inline(), g.diff(20 + g.int(20)), "```\n" + g.log(15 + g.int(15)) + "\n```", g.inline()].join("\n\n")));
      break;
    case "edge":
      for (let i = 0; i < 3; i++) {
        out.push(a([
          `Escaped \\[not a link\\](${g.path()}) and [nested [${g.words(1)}]](${g.absPath()})`,
          `Autolink https://example.com/${g.pick(WORDS)} and www.${g.pick(WORDS)}.dev and <mailto:dev@example.com>`,
          g.sentence(10, 0.5) + " " + g.words(6, 0.7),
          "```ts\nunterminated " + g.words(5) + "\n``",
          `Windows C:\\Users\\dev\\${g.pick(FILES)} and \`D:\\work\\${g.pick(FILES)}\``,
          `~~${g.words(2)}~~ <b>${g.words(2)}</b> &amp; ${g.words(3)}  `,
        ].join("\n\n"), g.r() < 0.5 ? false : undefined));
      }
      break;
    case "filelinks": {
      const dup = g.pick(FILES);
      for (let i = 0; i < 2; i++) {
        const links: string[] = [];
        for (let j = 0; j < 6; j++) links.push(`[${dup}](/repo/project/${g.pick(DIRS)}/${dup}:${1 + g.int(80)})`);
        out.push(a([`Touched ${links.join(", ")}.`, g.list(3), `![shot](${g.path().replace(/\.\w+$/, ".png")})`, `See \`${g.path()}\` and \`${g.absPath()}:${g.int(50)}\`.`].join("\n\n")));
      }
      break;
    }
  }
  return out;
}

export function threadCorpus(split: Split): ThreadItem[] {
  const items: ThreadItem[] = [];
  for (const arch of THREAD_ARCHES) {
    for (let k = 0; k < ITEMS_PER_ARCH; k++) {
      const g = new Gen(rng(`threadFindText|${split}|${arch}|${k}`));
      items.push({ item_id: `${split}.${arch}.${k}`, group_id: `${split}.${arch}`, messages: threadMessages(arch, g) });
    }
  }
  return items;
}

// ----------------------------------------------------------------------------------- markdownChunks
const CHUNK_ARCHES = ["prose", "fences", "lists", "tables", "quotes", "math", "html", "edge"] as const;

function chunkDoc(arch: (typeof CHUNK_ARCHES)[number], g: Gen): string {
  const blocks: string[] = [];
  const target = 14_000 + g.int(10_000);
  let size = 0;
  while (size < target) {
    let b: string;
    switch (arch) {
      case "prose": b = g.r() < 0.2 ? `## ${g.words(3)}` : g.inline() + " " + g.inline(); break;
      case "fences": b = g.r() < 0.5 ? g.code(5 + g.int(20)) : g.inline(); break;
      case "lists": b = g.list(3 + g.int(6)); break;
      case "tables": b = g.r() < 0.5 ? g.table(4 + g.int(10)) : g.inline(); break;
      case "quotes": b = g.inline().split(" ").reduce((acc, w, i) => acc + (i % 9 === 8 ? "\n> " : " ") + w, ">"); break;
      case "math": b = g.r() < 0.4 ? "$$\n" + `\\sum_{i=${g.int(3)}}^{${g.int(9)}} x_i^${g.int(4)}` + "\n$$" : `Inline $x_${g.int(9)}$ ${g.inline()}`; break;
      case "html": b = g.r() < 0.3 ? `<details>\n<summary>${g.words(2)}</summary>\n\n${g.inline()}\n\n</details>` : g.r() < 0.5 ? `<div class="${g.pick(WORDS)}">\n${g.words(6)}\n</div>` : g.inline(); break;
      default: {
        const choices = [
          "```\nunclosed " + g.words(4),
          "\t" + g.words(5) + "\n\t" + g.words(4),
          `${g.words(4)}\r\n${g.words(4)}\r\n`,
          `${g.words(3)}\n===`,
          `* * *`,
          `   - ${g.words(3)}\n\n      ${g.words(3)}`,
          `[ref${g.int(99)}]: https://example.com/${g.pick(WORDS)}`,
          g.sentence(12, 0.6),
        ];
        b = g.pick(choices);
      }
    }
    blocks.push(b);
    size += b.length + 2;
  }
  return blocks.join("\n\n");
}

export function chunkCorpus(split: Split): ChunkItem[] {
  const items: ChunkItem[] = [];
  for (const arch of CHUNK_ARCHES) {
    for (let k = 0; k < ITEMS_PER_ARCH; k++) {
      const g = new Gen(rng(`markdownChunks|${split}|${arch}|${k}`));
      items.push({ item_id: `${split}.${arch}.${k}`, group_id: `${split}.${arch}`, text: chunkDoc(arch, g), targetChars: [2048, 4096, 8192][k % 3]!, math: arch !== "prose" || k !== 1 });
    }
  }
  return items;
}
