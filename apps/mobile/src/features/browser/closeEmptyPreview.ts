const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === "1";

/**
 * Preview routes close themselves once their thread has nothing left to show. The showcase fixture
 * thread has no device previews or browser tabs, so closing there would pop the matrix back to Home
 * and the surface would never be captured; showcase builds keep the empty themed shell instead.
 */
export function shouldCloseEmptyPreview(
  settled: boolean,
  count: number,
  showcase: boolean = SHOWCASE_ENABLED,
): boolean {
  return settled && count === 0 && !showcase;
}
