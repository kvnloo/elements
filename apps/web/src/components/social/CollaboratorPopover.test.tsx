import { describe, expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { CollaboratorPopover } from "./CollaboratorPopover";

describe("CollaboratorPopover", () => {
  it("renders its children untouched outside a pull request or issue", () => {
    const html = renderToStaticMarkup(
      <CollaboratorPopover actor={{ login: "octo", name: "Octo" } as never}>
        <span>octo</span>
      </CollaboratorPopover>,
    );
    expect(html).toBe("<span>octo</span>");
  });

  it("renders nothing extra for a missing actor", () => {
    const html = renderToStaticMarkup(
      <CollaboratorPopover actor={null}>
        <span>ghost</span>
      </CollaboratorPopover>,
    );
    expect(html).toBe("<span>ghost</span>");
  });
});
