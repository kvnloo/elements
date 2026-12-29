/** Live voice (`z0live`) ships enabled in Elements unless explicitly turned off with EXPO_PUBLIC_Z0LIVE=0. */
export const Z0LIVE_ENABLED = process.env.EXPO_PUBLIC_Z0LIVE !== "0";
