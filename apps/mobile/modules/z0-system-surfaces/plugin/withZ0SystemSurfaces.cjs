const { withStringsXml, AndroidConfig } = require("expo/config-plugins");

/**
 * The Quick Settings tiles (Z0TileService) open `<scheme>://…`. The scheme differs per build
 * variant (dev / preview / z0live side-by-side), so the tiles read it from a string resource that
 * this plugin writes from the resolved Expo config instead of hard-coding one.
 */
module.exports = function withZ0SystemSurfaces(config) {
  return withStringsXml(config, (next) => {
    const scheme = Array.isArray(next.scheme) ? next.scheme[0] : next.scheme;
    if (typeof scheme !== "string" || scheme.length === 0) {
      throw new Error("withZ0SystemSurfaces: the Expo config has no scheme to deep-link tiles to.");
    }
    next.modResults = AndroidConfig.Strings.setStringItem(
      [{ $: { name: "z0_link_scheme", translatable: "false" }, _: scheme }],
      next.modResults,
    );
    return next;
  });
};
