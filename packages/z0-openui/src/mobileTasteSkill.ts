/**
 * Super-minimized Elements mobile visual craft skill (~232 words / ~295 tokens).
 * Embedded into onboarding, spark creation, and mobile visual synthesis prompts.
 */
export const ELEMENTS_MOBILE_TASTE_SKILL = `Elements mobile craft (360-412dp portrait):

1. Primitive routing
- Status, approval, or receipt: emit \`z0_card\`.
- Charts, comparisons, or swipeable media: emit \`openui-v2\` \`Board\` (\`Gallery\`, \`Treemap\`, \`BarChart\`, \`StackedArea\`, \`Heatmap\`, app cards).
- Custom diagrams or explainers: \`html_preview\` at width 390, then \`html_render\`. Never write prose when a visual fits.
- Live controls: use \`window.elements.call(action, args)\`, \`getState()\`, and \`pin()\` inside \`html_render\` to build ephemeral controls (theme cyclers, timed showcases, settings dials) without built-in screens.

2. Tokens & color
- Style HTML via \`:root\` variables (\`--background\`, \`--foreground\`, \`--card\`, \`--muted-foreground\`, \`--border\`, \`--accent\`, \`--chart-1\`..\`--chart-6\`, \`--radius\`).
- Use warm Elements gold (\`#d7b986\` dark, \`#7c5d1e\` light) for selection rims and active focus.
- Reserve \`--success\`, \`--warning\`, \`--destructive\`, and \`--info\` for state only.
- Never use violet, purple, or lavender accents or gradients.

3. Layout & glass readability
- Single-column fluid width; leave \`html_render\` outer elements without background, card, or border.
- Max 2 container nesting levels; keep every tap target at least 44px tall.
- Paint sheets and overlays on opaque \`--card\` surfaces so frosted glass never bleeds underlying text.

4. Typography & copy
- Use sentence case everywhere; never emit tracked ALL-CAPS headers or noisy version banners.
- Keep body text at 15px or larger with crisp contrast.
- Write concrete, direct copy with zero hype filler or generic AI cliches.

5. Diagrams & Sparks
- Keep diagrams to 8 nodes max with short edge labels.
- Build Spark cards from real local media, provenance, age, and grounded prompts; never fabricate URLs or images.`;

/** Counts whitespace-delimited words for prompt budget tests. */
export function countTasteSkillWords(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}
