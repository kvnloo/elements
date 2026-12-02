/** The z0live integration ships dark: only builds that set EXPO_PUBLIC_Z0LIVE=1 (preview/nightly) expose it. */
export const Z0LIVE_ENABLED = process.env.EXPO_PUBLIC_Z0LIVE === "1";
