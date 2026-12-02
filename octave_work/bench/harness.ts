// Shared Octave-X bench driver: differential exact-output check FIRST, then pinned wall-clock timing.
// Last stdout line: {"ok":true,"value":..,"metrics":{..},"raw":[{item_id,group_id,values:{ms,exact,syntax}}]}
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { rng, type Split } from "./corpus.ts";

export interface BenchItem { readonly item_id: string; readonly group_id: string }
export interface BenchSpec<I extends BenchItem> {
  readonly target: string;
  readonly exports: Readonly<Record<string, number>>; // export name -> function arity ("const" for values)
  readonly corpus: (split: Split) => I[];
  readonly run: (mod: Record<string, any>, item: I) => unknown;
}

function arg(name: string, fallback?: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) return process.argv[i + 1]!;
  if (fallback === undefined) throw new Error(`missing --${name}`);
  return fallback;
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
type Row = { item_id: string; group_id: string; values: { ms: number; exact: number; syntax: number } };
// The host reducer sums item-sorted rows; sum in the same order so `value` equals it bit for bit.
const sortRows = (rows: Row[]) => rows.sort((a, b) => (a.item_id < b.item_id ? -1 : a.item_id > b.item_id ? 1 : 0));
const total = (rows: Row[]) => rows.reduce((a, x) => a + x.values.ms, 0);

export async function main<I extends BenchItem>(spec: BenchSpec<I>): Promise<void> {
  const mod = arg("mod");
  const split = arg("split") as Split;
  const seed = Number(arg("seed", "0"));
  const reps = Number(arg("reps", "5"));
  const warm = Number(arg("warmup", "2"));
  const expectedPath = arg("expected", "");
  const emit = arg("emit-hashes", "");
  const items = spec.corpus(split);
  const fail = (why: string) => {
    const raw = sortRows(items.map((it) => ({ item_id: it.item_id, group_id: it.group_id, values: { ms: 1e6, exact: 0, syntax: 0 } })));
    console.log(JSON.stringify({ ok: true, value: total(raw), metrics: { exact_output_match: 0, syntax_and_types_ok: 0 }, raw, error: why }));
  };
  let m: Record<string, any>;
  try {
    m = await import(mod);
  } catch (e) {
    return fail(`import: ${String(e).slice(0, 300)}`);
  }
  // Export surface must match the base exactly (names and arity).
  const names = Object.keys(m).sort();
  const want = Object.keys(spec.exports).sort();
  if (JSON.stringify(names) !== JSON.stringify(want)) return fail(`exports ${names.join(",")}`);
  for (const [k, arity] of Object.entries(spec.exports)) {
    if (arity >= 0 && (typeof m[k] !== "function" || m[k].length !== arity)) return fail(`arity ${k}`);
  }
  // 1) Differential exact-output check against the frozen baseline hashes.
  const hashes: Record<string, string> = {};
  for (const it of items) {
    try {
      hashes[it.item_id] = sha(JSON.stringify(spec.run(m, it)));
    } catch (e) {
      hashes[it.item_id] = `throw:${String(e).slice(0, 120)}`;
    }
  }
  if (emit) {
    writeFileSync(emit, JSON.stringify(hashes, null, 1));
  }
  const expected: Record<string, string> | null = expectedPath && existsSync(expectedPath) ? JSON.parse(readFileSync(expectedPath, "utf8")) : null;
  // 2) Timing: warmup passes, then `reps` seeded-shuffled passes; per-item minimum wall ms (robust to
  //    host interference: A/A stabilization step, see LEDGER aa rows).
  const order = items.map((_, i) => i);
  for (let w = 0; w < warm; w++) for (const it of items) spec.run(m, it);
  const samples: number[][] = items.map(() => []);
  const r = rng(`order|${spec.target}|${split}|${seed}`);
  for (let rep = 0; rep < reps; rep++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    for (const i of order) {
      const t0 = performance.now();
      spec.run(m, items[i]!);
      samples[i]!.push(performance.now() - t0);
    }
  }
  const best = (xs: number[]) => xs.reduce((a, b) => (b < a ? b : a), Infinity);
  const raw = sortRows(items.map((it, i) => ({
    item_id: it.item_id,
    group_id: it.group_id,
    values: { ms: Number(best(samples[i]!).toFixed(4)), exact: expected && expected[it.item_id] === hashes[it.item_id] ? 1 : 0, syntax: 1 },
  })));
  const value = total(raw);
  const exact = Math.min(...raw.map((x) => x.values.exact));
  console.log(JSON.stringify({ ok: true, value, metrics: { exact_output_match: exact, syntax_and_types_ok: 1 }, raw }));
}
