import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

// A static import of a route module in Stack.tsx puts it back on the launch path.
const STACK = NodeFS.readFileSync(new URL("./Stack.tsx", import.meta.url), "utf8");
const LAZY = NodeFS.readFileSync(new URL("./lazy-route-screens.tsx", import.meta.url), "utf8");

it("declares every lazy screen with a require(), never a static import", () => {
  expect(LAZY).not.toMatch(/^import .* from "\.\/features/m);
  const declared = [...LAZY.matchAll(/^export const (\w+) = lazyScreen/gm)].map((m) => m[1]);
  expect(declared.length).toBeGreaterThan(80);
  for (const name of declared) {
    expect(LAZY, name).toMatch(
      new RegExp(`${name} = lazyScreen\\(\\s*\\(\\) =>[\\s\\S]*?require\\(`),
    );
  }
});

it("keeps the heavy route families out of Stack.tsx's static imports", () => {
  const staticImports = [...STACK.matchAll(/^import [^;]*?from "([^"]+)";/gms)].map((m) => m[1]);
  for (const family of ["pull-requests", "issues", "terminal", "browser", "hermes", "workflows"]) {
    expect(
      staticImports.filter((specifier) => specifier?.includes(`/features/${family}/`)),
    ).toEqual([]);
  }
});
