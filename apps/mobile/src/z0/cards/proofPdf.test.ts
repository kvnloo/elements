import { describe, expect, it } from "vite-plus/test";

import { PROOF_PDF_TEXT, buildProofPdf } from "./proofPdf";

describe("buildProofPdf", () => {
  const pdf = buildProofPdf();

  it("is a single-page PDF carrying the proof text", () => {
    expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdf.endsWith("%%EOF\n")).toBe(true);
    expect(pdf).toContain(`(${PROOF_PDF_TEXT}) Tj`);
    expect(pdf).toContain("/Count 1");
  });

  it("points every xref entry at its object and startxref at the table", () => {
    const table = /xref\n0 (\d+)\n([\s\S]*?)trailer/.exec(pdf);
    expect(table).not.toBeNull();
    const rows = table![2]!.trim().split("\n").slice(1);
    expect(rows).toHaveLength(Number(table![1]) - 1);
    rows.forEach((row, i) => {
      expect(pdf.slice(Number(row.slice(0, 10))).startsWith(`${i + 1} 0 obj`)).toBe(true);
    });
    const start = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(start).startsWith("xref\n")).toBe(true);
  });

  it("declares a stream length equal to the stream bytes", () => {
    const m = /\/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/.exec(pdf)!;
    expect(m[2]!.length).toBe(Number(m[1]));
  });

  it("escapes PDF string delimiters", () => {
    expect(buildProofPdf("a(b)\\c")).toContain("(a\\(b\\)\\\\c) Tj");
  });
});
