import { describe, expect, it } from "vite-plus/test";

import { RECEIPT_STACK_FONT_SCALE, receiptLayout } from "./receiptLayout";

describe("receiptLayout", () => {
  it("keeps the compact single row at 0.65x and 1.0x", () => {
    expect(receiptLayout(0.65, 3)).toBe("inline");
    expect(receiptLayout(1, 3)).toBe("inline");
    expect(receiptLayout(RECEIPT_STACK_FONT_SCALE, 3)).toBe("inline");
  });

  it("stacks the retime chips on their own row at large text", () => {
    expect(receiptLayout(1.3, 3)).toBe("stacked");
    expect(receiptLayout(2, 3)).toBe("stacked");
  });

  it("a settle receipt has no chips, so it never needs a second row", () => {
    expect(receiptLayout(2, 0)).toBe("inline");
  });
});
