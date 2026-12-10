/** Build-time switch. Metro inlines `process.env.EXPO_PUBLIC_*`, so release builds drop the route. */
export const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === "1";
