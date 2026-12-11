#!/usr/bin/env node

import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const __dirname = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const PACKAGE_DIR = NodePath.resolve(__dirname, "..");
const REPO_ROOT = NodePath.resolve(PACKAGE_DIR, "../..");
const BRAND_JSON_PATH = NodePath.join(PACKAGE_DIR, "brand.json");
const ASSETS_MANIFEST_PATH = NodePath.join(PACKAGE_DIR, "brand-assets.manifest.json");
const ASSETS_SRC_DIR = NodePath.join(PACKAGE_DIR, "assets");

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WINDOWS_ICON_SIZES = [16, 24, 32, 48, 64, 128, 256];
const ANDROID_ADAPTIVE_CANVAS = 432;
const ANDROID_SPLASH_CANVAS = 1152;
const ANDROID_NOTIFICATION_CANVAS = 96;
const TEMPLATE_VERSION = "elements-brand-v1";

const TEXT_BOX = { x: 10, y: 10, width: 100, height: 100 };

const CHANNELS = {
  prod: {
    bgTop: "#0B0C0C",
    bgBottom: "#1A160F",
    glowColor: "#D7B986",
    glowOpacity: "0.22",
    borderColor: "#4A3F29",
    markFill: "#ECE8DF",
    dotFill: "#D7B986",
  },
  nightly: {
    bgTop: "#07090D",
    bgBottom: "#0E1C27",
    glowColor: "#5FD0E0",
    glowOpacity: "0.20",
    borderColor: "#1D5A66",
    markFill: "#ECE8DF",
    dotFill: "#5FD0E0",
  },
  dev: {
    bgTop: "#E6CC9A",
    bgBottom: "#C9A56A",
    glowColor: "#FFFFFF",
    glowOpacity: "0.30",
    borderColor: "#8A6A35",
    markFill: "#1A1409",
    dotFill: "#0B5563",
  },
};

function sha256Hex(bufferOrString) {
  return NodeCrypto.createHash("sha256").update(bufferOrString).digest("hex");
}

function readPngDimensions(contents, relPath) {
  if (
    contents.length < 24 ||
    !contents.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) ||
    contents.toString("ascii", 12, 16) !== "IHDR"
  ) {
    throw new Error(`Invalid PNG file: ${relPath}`);
  }
  return {
    width: contents.readUInt32BE(16),
    height: contents.readUInt32BE(20),
  };
}

function validateIcoHeader(contents, relPath) {
  if (contents.length < 22 || contents.readUInt16LE(0) !== 0 || contents.readUInt16LE(2) !== 1) {
    throw new Error(`Invalid ICO header: ${relPath}`);
  }
  const count = contents.readUInt16LE(4);
  if (count < 1 || contents.length < 6 + count * 16) {
    throw new Error(`Invalid ICO directory count in ${relPath}`);
  }
}

function encodePngIco(images) {
  const headerSize = 6;
  const directoryEntrySize = 16;
  const header = Buffer.alloc(headerSize + directoryEntrySize * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  let imageOffset = header.length;
  images.forEach((image, index) => {
    const entryOffset = headerSize + index * directoryEntrySize;
    const encodedSize = image.size === 256 ? 0 : image.size;
    header.writeUInt8(encodedSize, entryOffset);
    header.writeUInt8(encodedSize, entryOffset + 1);
    header.writeUInt8(0, entryOffset + 2);
    header.writeUInt8(0, entryOffset + 3);
    header.writeUInt16LE(1, entryOffset + 4);
    header.writeUInt16LE(32, entryOffset + 6);
    header.writeUInt32LE(image.contents.length, entryOffset + 8);
    header.writeUInt32LE(imageOffset, entryOffset + 12);
    imageOffset += image.contents.length;
  });

  return Buffer.concat([header, ...images.map((image) => image.contents)]);
}

function wordmarkPathsMarkup(wordmark, markFill, dotFill) {
  const { zPath, outerZeroPath, accentDot } = wordmark;
  if (dotFill) {
    return [
      `<path d="${zPath}" fill="${markFill}" />`,
      `<path d="${outerZeroPath}" fill="${markFill}" fill-rule="evenodd" />`,
      `<circle cx="${accentDot.cx}" cy="${accentDot.cy}" r="${accentDot.r}" fill="${dotFill}" />`,
    ].join("\n    ");
  }
  return `<path d="${wordmark.path}" fill="${markFill}" fill-rule="evenodd" />`;
}

function wordmarkTransform(
  canvasSize,
  fraction,
  centerX = canvasSize / 2,
  centerY = canvasSize / 2,
) {
  const scale = (canvasSize * fraction) / TEXT_BOX.width;
  const tx = centerX - (TEXT_BOX.x + TEXT_BOX.width / 2) * scale;
  const ty = centerY - (TEXT_BOX.y + TEXT_BOX.height / 2) * scale;
  return `translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${scale.toFixed(4)})`;
}

function buildChannelBackgroundLayer(channelKey, size, rx = 0, inset = 0) {
  const palette = CHANNELS[channelKey];
  const innerSize = size - inset * 2;
  const clipId = `clip-${channelKey}-${size}-${rx}`;
  const gradId = `grad-${channelKey}-${size}`;
  const glowId = `glow-${channelKey}-${size}`;
  const borderWidth = Math.max(1.5, size * 0.004);

  const shapeAttr = `x="${inset}" y="${inset}" width="${innerSize}" height="${innerSize}"${rx > 0 ? ` rx="${rx}"` : ""}`;

  let channelDecor = "";
  if (channelKey === "dev") {
    const step = innerSize / 8;
    const lines = [];
    for (let i = 1; i < 8; i++) {
      const pos = (inset + i * step).toFixed(1);
      lines.push(
        `<line x1="${pos}" y1="${inset}" x2="${pos}" y2="${inset + innerSize}" stroke="#1A1409" stroke-opacity="0.1" stroke-width="${Math.max(1, size * 0.0025).toFixed(2)}" />`,
        `<line x1="${inset}" y1="${pos}" x2="${inset + innerSize}" y2="${pos}" stroke="#1A1409" stroke-opacity="0.1" stroke-width="${Math.max(1, size * 0.0025).toFixed(2)}" />`,
      );
    }
    const center = (size / 2).toFixed(1);
    const guideR = (innerSize * 0.34).toFixed(1);
    lines.push(
      `<circle cx="${center}" cy="${center}" r="${guideR}" stroke="#1A1409" stroke-opacity="0.12" stroke-width="${Math.max(1, size * 0.0025).toFixed(2)}" stroke-dasharray="${(size * 0.015).toFixed(1)} ${(size * 0.015).toFixed(1)}" fill="none" />`,
    );
    channelDecor = lines.join("\n    ");
  } else if (channelKey === "nightly") {
    const y1 = (inset + innerSize * 0.72).toFixed(1);
    const y2 = (inset + innerSize * 0.28).toFixed(1);
    channelDecor = `<path d="M ${inset} ${y1} C ${(inset + innerSize * 0.32).toFixed(1)} ${(inset + innerSize * 0.45).toFixed(1)}, ${(inset + innerSize * 0.65).toFixed(1)} ${(inset + innerSize * 0.62).toFixed(1)}, ${inset + innerSize} ${y2} L ${inset + innerSize} ${inset + innerSize} L ${inset} ${inset + innerSize} Z" fill="#5FD0E0" fill-opacity="0.1" />`;
  }

  return {
    defs: `
    <linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.bgTop}" />
      <stop offset="100%" stop-color="${palette.bgBottom}" />
    </linearGradient>
    <radialGradient id="${glowId}" cx="0.5" cy="0.38" r="0.62">
      <stop offset="0%" stop-color="${palette.glowColor}" stop-opacity="${palette.glowOpacity}" />
      <stop offset="100%" stop-color="${palette.bgTop}" stop-opacity="0" />
    </radialGradient>
    <clipPath id="${clipId}">
      <rect ${shapeAttr} />
    </clipPath>`,
    body: `
    <g clip-path="url(#${clipId})">
      <rect ${shapeAttr} fill="url(#${gradId})" />
      <rect ${shapeAttr} fill="url(#${glowId})" />
      ${channelDecor}
    </g>
    ${
      rx > 0
        ? `<rect x="${(inset + borderWidth / 2).toFixed(2)}" y="${(inset + borderWidth / 2).toFixed(2)}" width="${(innerSize - borderWidth).toFixed(2)}" height="${(innerSize - borderWidth).toFixed(2)}" rx="${Math.max(1, rx - borderWidth / 2).toFixed(2)}" stroke="${palette.borderColor}" stroke-opacity="0.55" stroke-width="${borderWidth.toFixed(2)}" fill="none" />`
        : ""
    }`,
  };
}

function buildChannelIconSvg(brand, channelKey, options) {
  const { size, rounded = false, macInset = false, markFraction = 0.58 } = options;
  const palette = CHANNELS[channelKey];
  const inset = macInset ? Math.round(size * (100 / 1024)) : 0;
  const tileSize = size - inset * 2;
  const rx = rounded ? Math.round(tileSize * 0.225) : 0;
  const bg = buildChannelBackgroundLayer(channelKey, size, rx, inset);
  const effectiveFraction = (tileSize / size) * markFraction;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none">
  <defs>${bg.defs}
  </defs>
  ${bg.body}
  <g transform="${wordmarkTransform(size, effectiveFraction)}">
    ${wordmarkPathsMarkup(brand.wordmark, palette.markFill, palette.dotFill)}
  </g>
</svg>`;
}

function buildForegroundMarkSvg(brand, size, fraction, fillColor, dotFill = null) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none">
  <g transform="${wordmarkTransform(size, fraction)}">
    ${wordmarkPathsMarkup(brand.wordmark, fillColor, dotFill)}
  </g>
</svg>`;
}

function buildTextLayerSvg(brand) {
  return `<svg width="128" height="128" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">\n  <path d="${brand.wordmark.path}" fill="white" fill-rule="evenodd"/>\n</svg>\n`;
}

function buildLogoSvg(brand) {
  return `<svg width="128" height="128" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">\n  <path d="M0 24C0 10.7452 10.7452 0 24 0H104C117.255 0 128 10.7452 128 24V104C128 117.255 117.255 128 104 128H24C10.7452 128 0 117.255 0 104V24Z" fill="#0B0C0C"/>\n  <path d="${brand.wordmark.zPath}" fill="#ECE8DF"/>\n  <path d="${brand.wordmark.outerZeroPath}" fill="#ECE8DF" fill-rule="evenodd"/>\n  <circle cx="${brand.wordmark.accentDot.cx}" cy="${brand.wordmark.accentDot.cy}" r="${brand.wordmark.accentDot.r}" fill="#D7B986"/>\n</svg>\n`;
}

function buildWidgetMarkSvg(brand) {
  return `<svg width="100" height="100" viewBox="${brand.wordmark.viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg">\n  <path d="${brand.wordmark.path}" fill="black" fill-rule="evenodd"/>\n</svg>\n`;
}

function formatTsValue(value, indentLevel = 0) {
  const indent = "  ".repeat(indentLevel);
  const childIndent = "  ".repeat(indentLevel + 1);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const items = value.map((item) => `${childIndent}${formatTsValue(item, indentLevel + 1)},`);
    return `[\n${items.join("\n")}\n${indent}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    const lines = entries.map(([key, entryValue]) => {
      const safeKey = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
      if (typeof entryValue === "string") {
        const encoded = JSON.stringify(entryValue);
        const inline = `${childIndent}${safeKey}: ${encoded},`;
        if (inline.length > 100 && safeKey.length > 4) {
          return `${childIndent}${safeKey}:\n${childIndent}  ${encoded},`;
        }
        return inline;
      }
      return `${childIndent}${safeKey}: ${formatTsValue(entryValue, indentLevel + 1)},`;
    });
    return `{\n${lines.join("\n")}\n${indent}}`;
  }
  return JSON.stringify(value);
}

function renderBrandDataTs(brand) {
  return `// Generated by packages/z0-brand/scripts/apply-brand.mjs from packages/z0-brand/brand.json.\nexport const BRAND_CONFIG = ${formatTsValue(brand)} as const;\n`;
}

function renderMetainfoXml(brand) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<component type="desktop-application">
  <id>com.t3tools.t3code</id>
  <metadata_license>CC0-1.0</metadata_license>
  <project_license>MIT</project_license>
  <name>${brand.name}</name>
  <summary>${brand.summary}</summary>
  <developer id="com.t3tools">
    <name>${brand.developer}</name>
  </developer>
  <description>
    <p>
      ${brand.description}
    </p>
    <p>
      Connect from desktop, web, or mobile to continue working remotely.
    </p>
  </description>
  <launchable type="desktop-id">t3code.desktop</launchable>
  <icon type="stock">t3code</icon>
  <provides>
    <binary>t3code</binary>
  </provides>
  <categories>
    <category>Development</category>
  </categories>
  <url type="homepage">${brand.homepage}</url>
  <url type="bugtracker">${brand.issuesUrl}</url>
  <url type="vcs-browser">${brand.repository}</url>
</component>
`;
}

function renderReadmeHeader(brand) {
  return `<!-- z0-brand:start -->

> **Unofficial fork of [pingdotgg/t3code](${brand.upstreamRepo}).** ${brand.unofficialNotice} What's different, branch roles, and sync: see [FORK.md](FORK.md).

<p align="center">
  <a href="${brand.repository}">
    <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="${brand.name} logo" />
  </a>
</p>

<h1 align="center">${brand.name}</h1>

<p align="center">${brand.summary}</p>

<p align="center">
  <a href="${brand.repository}"><strong>Repository</strong></a> ·
  <a href="./FORK.md">Fork Notes</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="${brand.upstreamRepo}">Upstream</a>
</p>
<!-- z0-brand:end -->

`;
}

function applyReadmeHeader(existing, brand) {
  const header = renderReadmeHeader(brand);
  const startMarker = "<!-- z0-brand:start -->";
  const endMarker = "<!-- z0-brand:end -->";
  const startIdx = existing.indexOf(startMarker);
  const endIdx = existing.indexOf(endMarker);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const afterEnd = existing.slice(endIdx + endMarker.length).replace(/^\r?\n*/, "");
    return `${header}${afterEnd}`;
  }
  const anchor = "## What you get";
  const anchorIdx = existing.indexOf(anchor);
  if (anchorIdx === -1) {
    throw new Error("Could not find '## What you get' anchor in README.md");
  }
  return `${header}${existing.slice(anchorIdx)}`;
}

function applyDmgSvg(existing, brand, fillColor) {
  const svgBlockRe =
    /<svg x="32" y="23" width="\d+" height="18" viewBox="[^"]+" fill="[^"]+">[\s\S]*?<\/svg>/;
  if (!svgBlockRe.test(existing)) {
    throw new Error("Could not locate top-left wordmark <svg> block in DMG background");
  }
  const replacementSvg = `<svg x="32" y="23" width="84" height="18" viewBox="${brand.headerWordmark.viewBox}" fill="${fillColor}">\n    <path d="${brand.headerWordmark.path}" fill-rule="evenodd"/>\n  </svg>`;
  let next = existing
    .replace(
      /<!-- Official mark from [^>]*-->/,
      "<!-- Branded mark managed by packages/z0-brand/scripts/apply-brand.mjs. -->",
    )
    .replace(svgBlockRe, replacementSvg)
    .replace(/Drag [^<]+ into Applications\./, `Drag ${brand.name} into Applications.`);
  return next;
}

function applyInstallerNsh(existing, brand) {
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  let next = existing.replace(/\r?\n/g, "\n");
  next = next.replace(
    /Where-Object \{ \$\$_ -in '[^']+', '[^']+', '[^']+' \}/,
    `Where-Object { $$_ -in '${brand.name} (Alpha)', '${brand.name} (Beta)', '${brand.name} (Nightly)' }`,
  );
  next = next.replace(
    /\$\{If\} \$1 == "[^"]+"\n      \$\{OrIf\} \$1 == "[^"]+"\n      \$\{OrIf\} \$1 == "[^"]+"/,
    `\${If} $1 == "${brand.name} (Alpha)"\n      \${OrIf} $1 == "${brand.name} (Beta)"\n      \${OrIf} $1 == "${brand.name} (Nightly)"`,
  );
  return eol === "\r\n" ? next.replace(/\n/g, "\r\n") : next;
}

async function computeTextTargets(brand) {
  const manifestPath = "apps/web/public/manifest.webmanifest";
  const manifest = JSON.parse(
    await NodeFSP.readFile(NodePath.join(REPO_ROOT, manifestPath), "utf8"),
  );
  const nextManifest = `${JSON.stringify(
    {
      ...manifest,
      name: brand.name,
      short_name: brand.name,
      background_color: brand.backgroundColor,
      theme_color: brand.themeColor,
    },
    null,
    2,
  )}\n`;

  const indexHtmlPath = "apps/web/index.html";
  const indexHtml = await NodeFSP.readFile(NodePath.join(REPO_ROOT, indexHtmlPath), "utf8");
  if (!/<title>[^<]*<\/title>/.test(indexHtml)) {
    throw new Error("Could not find <title> in apps/web/index.html");
  }
  const nextIndexHtml = indexHtml.replace(/<title>[^<]*<\/title>/, `<title>${brand.name}</title>`);

  const desktopPkgPath = "apps/desktop/package.json";
  const desktopPkg = await NodeFSP.readFile(NodePath.join(REPO_ROOT, desktopPkgPath), "utf8");
  const nextDesktopPkg = desktopPkg.replace(
    /"productName": "[^"]+"/,
    `"productName": ${JSON.stringify(brand.productName)}`,
  );

  const dmgLatestPath = "apps/desktop/resources/dmg/dmg-background-latest.svg";
  const dmgLatest = await NodeFSP.readFile(NodePath.join(REPO_ROOT, dmgLatestPath), "utf8");
  const dmgNightlyPath = "apps/desktop/resources/dmg/dmg-background-nightly.svg";
  const dmgNightly = await NodeFSP.readFile(NodePath.join(REPO_ROOT, dmgNightlyPath), "utf8");

  const nshPath = "apps/desktop/resources/installer.nsh";
  const nsh = await NodeFSP.readFile(NodePath.join(REPO_ROOT, nshPath), "utf8");

  const readmePath = "README.md";
  const readme = await NodeFSP.readFile(NodePath.join(REPO_ROOT, readmePath), "utf8");

  return [
    ["packages/z0-brand/src/brandData.generated.ts", renderBrandDataTs(brand)],
    ["packages/z0-brand/assets/z0-mark.svg", buildTextLayerSvg(brand)],
    [
      "packages/z0-brand/assets/prod-icon.svg",
      buildChannelIconSvg(brand, "prod", { size: 1024, rounded: true }) + "\n",
    ],
    [
      "packages/z0-brand/assets/nightly-icon.svg",
      buildChannelIconSvg(brand, "nightly", { size: 1024, rounded: true }) + "\n",
    ],
    [
      "packages/z0-brand/assets/dev-icon.svg",
      buildChannelIconSvg(brand, "dev", { size: 1024, rounded: true }) + "\n",
    ],
    [manifestPath, nextManifest],
    [indexHtmlPath, nextIndexHtml],
    [desktopPkgPath, nextDesktopPkg],
    ["apps/desktop/resources/linux/com.t3tools.t3code.metainfo.xml", renderMetainfoXml(brand)],
    [dmgLatestPath, applyDmgSvg(dmgLatest, brand, "#303034")],
    [dmgNightlyPath, applyDmgSvg(dmgNightly, brand, "#edf0ff")],
    [nshPath, applyInstallerNsh(nsh, brand)],
    [readmePath, applyReadmeHeader(readme, brand)],
    ["assets/prod/app-icon.icon/Assets/text.svg", buildTextLayerSvg(brand)],
    ["assets/nightly/app-icon.icon/Assets/text.svg", buildTextLayerSvg(brand)],
    ["assets/dev/app-icon.icon/Assets/text.svg", buildTextLayerSvg(brand)],
    ["assets/prod/logo.svg", buildLogoSvg(brand)],
    ["apps/mobile/assets/widget/T3Mark.svg", buildWidgetMarkSvg(brand)],
  ];
}

async function computeSourceHash(brandRaw) {
  const scriptRaw = await NodeFSP.readFile(NodePath.join(__dirname, "apply-brand.mjs"), "utf8");
  return sha256Hex(`${TEMPLATE_VERSION}\n${brandRaw}\n${sha256Hex(scriptRaw)}`);
}

async function renderPng(sharp, svg, size) {
  return sharp(Buffer.from(svg), { density: 300 })
    .resize(size, size)
    .png({ compressionLevel: 9, effort: 7 })
    .toBuffer();
}

async function generateBinaryAssets(brand) {
  const { default: sharp } = await import("sharp");
  const outputs = [];

  async function addChannelAssets(channelKey, prefix) {
    const fullBleed1024 = await renderPng(
      sharp,
      buildChannelIconSvg(brand, channelKey, {
        size: 1024,
        rounded: false,
        macInset: false,
        markFraction: 0.58,
      }),
      1024,
    );
    const mac1024 = await renderPng(
      sharp,
      buildChannelIconSvg(brand, channelKey, {
        size: 1024,
        rounded: true,
        macInset: true,
        markFraction: 0.58,
      }),
      1024,
    );
    const universal1024 = await renderPng(
      sharp,
      buildChannelIconSvg(brand, channelKey, {
        size: 1024,
        rounded: true,
        macInset: false,
        markFraction: 0.58,
      }),
      1024,
    );
    const webApple180 = await renderPng(
      sharp,
      buildChannelIconSvg(brand, channelKey, {
        size: 180,
        rounded: false,
        macInset: false,
        markFraction: 0.58,
      }),
      180,
    );
    const web512 = await renderPng(
      sharp,
      buildChannelIconSvg(brand, channelKey, {
        size: 512,
        rounded: true,
        macInset: false,
        markFraction: 0.58,
      }),
      512,
    );
    const web192 = await renderPng(
      sharp,
      buildChannelIconSvg(brand, channelKey, {
        size: 192,
        rounded: true,
        macInset: false,
        markFraction: 0.58,
      }),
      192,
    );
    const web32 = await renderPng(
      sharp,
      buildChannelIconSvg(brand, channelKey, {
        size: 32,
        rounded: true,
        macInset: false,
        markFraction: 0.72,
      }),
      32,
    );
    const web16 = await renderPng(
      sharp,
      buildChannelIconSvg(brand, channelKey, {
        size: 16,
        rounded: true,
        macInset: false,
        markFraction: 0.72,
      }),
      16,
    );

    const icoEntries = [];
    for (const icoSize of WINDOWS_ICON_SIZES) {
      const markFraction = icoSize <= 24 ? 0.7 : icoSize <= 48 ? 0.64 : 0.58;
      const contents = await renderPng(
        sharp,
        buildChannelIconSvg(brand, channelKey, {
          size: icoSize,
          rounded: true,
          macInset: false,
          markFraction,
        }),
        icoSize,
      );
      icoEntries.push({ size: icoSize, contents });
    }
    const icoBuffer = encodePngIco(icoEntries);

    const dir = `assets/${channelKey}`;
    const webPrefix = channelKey === "prod" ? "t3-black" : prefix;
    outputs.push(
      [`${dir}/${prefix}-ios-1024.png`, fullBleed1024, "png"],
      [`${dir}/${prefix}-macos-1024.png`, mac1024, "png"],
      [`${dir}/${prefix}-universal-1024.png`, universal1024, "png"],
      [`${dir}/${webPrefix}-web-apple-touch-180.png`, webApple180, "png"],
      [`${dir}/${webPrefix}-web-icon-512x512.png`, web512, "png"],
      [`${dir}/${webPrefix}-web-icon-192x192.png`, web192, "png"],
      [`${dir}/${webPrefix}-web-favicon-32x32.png`, web32, "png"],
      [`${dir}/${webPrefix}-web-favicon-16x16.png`, web16, "png"],
      [`${dir}/${webPrefix}-web-favicon.ico`, icoBuffer, "ico"],
      [`${dir}/${webPrefix}-windows.ico`, icoBuffer, "ico"],
    );

    if (channelKey === "dev") {
      outputs.push(
        ["apps/web/public/apple-touch-icon.png", webApple180, "png"],
        ["apps/web/public/icon-512x512.png", web512, "png"],
        ["apps/web/public/icon-192x192.png", web192, "png"],
        ["apps/web/public/favicon-32x32.png", web32, "png"],
        ["apps/web/public/favicon-16x16.png", web16, "png"],
        ["apps/web/public/favicon.ico", icoBuffer, "ico"],
      );
    }
  }

  await addChannelAssets("prod", "black");
  await addChannelAssets("nightly", "nightly");
  await addChannelAssets("dev", "blueprint");

  const adaptiveForeground = await renderPng(
    sharp,
    buildForegroundMarkSvg(brand, ANDROID_ADAPTIVE_CANVAS, 0.5, "#ECE8DF", "#D7B986"),
    ANDROID_ADAPTIVE_CANVAS,
  );
  const adaptiveMark = await renderPng(
    sharp,
    buildForegroundMarkSvg(brand, ANDROID_ADAPTIVE_CANVAS, 0.5, "#FFFFFF", null),
    ANDROID_ADAPTIVE_CANVAS,
  );
  const bgDev = await renderPng(
    sharp,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ANDROID_ADAPTIVE_CANVAS}" height="${ANDROID_ADAPTIVE_CANVAS}" viewBox="0 0 ${ANDROID_ADAPTIVE_CANVAS} ${ANDROID_ADAPTIVE_CANVAS}" fill="none"><defs>${buildChannelBackgroundLayer("dev", ANDROID_ADAPTIVE_CANVAS, 0, 0).defs}</defs>${buildChannelBackgroundLayer("dev", ANDROID_ADAPTIVE_CANVAS, 0, 0).body}</svg>`,
    ANDROID_ADAPTIVE_CANVAS,
  );
  const bgNightly = await renderPng(
    sharp,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ANDROID_ADAPTIVE_CANVAS}" height="${ANDROID_ADAPTIVE_CANVAS}" viewBox="0 0 ${ANDROID_ADAPTIVE_CANVAS} ${ANDROID_ADAPTIVE_CANVAS}" fill="none"><defs>${buildChannelBackgroundLayer("nightly", ANDROID_ADAPTIVE_CANVAS, 0, 0).defs}</defs>${buildChannelBackgroundLayer("nightly", ANDROID_ADAPTIVE_CANVAS, 0, 0).body}</svg>`,
    ANDROID_ADAPTIVE_CANVAS,
  );
  const splashProd = await renderPng(
    sharp,
    buildChannelIconSvg(brand, "prod", {
      size: ANDROID_SPLASH_CANVAS,
      rounded: false,
      macInset: false,
      markFraction: 0.48,
    }),
    ANDROID_SPLASH_CANVAS,
  );
  const splashNightly = await renderPng(
    sharp,
    buildChannelIconSvg(brand, "nightly", {
      size: ANDROID_SPLASH_CANVAS,
      rounded: false,
      macInset: false,
      markFraction: 0.48,
    }),
    ANDROID_SPLASH_CANVAS,
  );
  const splashDev = await renderPng(
    sharp,
    buildChannelIconSvg(brand, "dev", {
      size: ANDROID_SPLASH_CANVAS,
      rounded: false,
      macInset: false,
      markFraction: 0.48,
    }),
    ANDROID_SPLASH_CANVAS,
  );
  const notificationIcon = await renderPng(
    sharp,
    buildForegroundMarkSvg(brand, ANDROID_NOTIFICATION_CANVAS, 0.78, "#FFFFFF", null),
    ANDROID_NOTIFICATION_CANVAS,
  );

  outputs.push(
    ["apps/mobile/assets/android-icon-foreground.png", adaptiveForeground, "png"],
    ["apps/mobile/assets/android-icon-mark.png", adaptiveMark, "png"],
    ["apps/mobile/assets/android-icon-background-dev.png", bgDev, "png"],
    ["apps/mobile/assets/android-icon-background-nightly.png", bgNightly, "png"],
    ["apps/mobile/assets/android-splash-icon-prod.png", splashProd, "png"],
    ["apps/mobile/assets/android-splash-icon-nightly.png", splashNightly, "png"],
    ["apps/mobile/assets/android-splash-icon-dev.png", splashDev, "png"],
    ["apps/mobile/assets/android-notification-icon.png", notificationIcon, "png"],
  );

  return outputs;
}

async function runCheck(textTargets, sourceHash) {
  const drift = [];
  for (const [relPath, expected] of textTargets) {
    const absPath = NodePath.join(REPO_ROOT, relPath);
    try {
      const actual = await NodeFSP.readFile(absPath, "utf8");
      if (actual !== expected) {
        drift.push(`text mismatch: ${relPath}`);
      }
    } catch {
      drift.push(`missing file: ${relPath}`);
    }
  }

  let manifest;
  try {
    manifest = JSON.parse(await NodeFSP.readFile(ASSETS_MANIFEST_PATH, "utf8"));
  } catch {
    drift.push("missing manifest: packages/z0-brand/brand-assets.manifest.json");
    manifest = null;
  }

  if (manifest) {
    if (manifest.sourceHash !== sourceHash) {
      drift.push(
        "sourceHash mismatch: brand.json or apply-brand.mjs changed; re-run apply-brand.mjs",
      );
    }
    for (const [relPath, meta] of Object.entries(manifest.files ?? {})) {
      const absPath = NodePath.join(REPO_ROOT, relPath);
      try {
        const bytes = await NodeFSP.readFile(absPath);
        if (sha256Hex(bytes) !== meta.sha256) {
          drift.push(`binary sha256 mismatch: ${relPath}`);
          continue;
        }
        if (meta.kind === "png") {
          const dims = readPngDimensions(bytes, relPath);
          if (dims.width !== meta.width || dims.height !== meta.height) {
            drift.push(
              `png dimension mismatch (${dims.width}x${dims.height} != ${meta.width}x${meta.height}): ${relPath}`,
            );
          }
        } else if (meta.kind === "ico") {
          validateIcoHeader(bytes, relPath);
        }
      } catch (error) {
        drift.push(
          `binary check failed for ${relPath}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  if (drift.length > 0) {
    console.error("elements branding drift detected:");
    for (const item of drift) {
      console.error(`  - ${item}`);
    }
    process.exitCode = 1;
    return;
  }
  process.stdout.write("elements branding check passed.\n");
}

async function runApply(textTargets, brand, sourceHash) {
  await NodeFSP.mkdir(ASSETS_SRC_DIR, { recursive: true });
  for (const [relPath, contents] of textTargets) {
    const absPath = NodePath.join(REPO_ROOT, relPath);
    await NodeFSP.mkdir(NodePath.dirname(absPath), { recursive: true });
    await NodeFSP.writeFile(absPath, contents, "utf8");
  }

  const binaries = await generateBinaryAssets(brand);
  const manifestFiles = {};
  for (const [relPath, bytes, kind] of binaries) {
    const absPath = NodePath.join(REPO_ROOT, relPath);
    await NodeFSP.mkdir(NodePath.dirname(absPath), { recursive: true });
    await NodeFSP.writeFile(absPath, bytes);
    const meta = {
      kind,
      sha256: sha256Hex(bytes),
    };
    if (kind === "png") {
      const dims = readPngDimensions(bytes, relPath);
      meta.width = dims.width;
      meta.height = dims.height;
    } else {
      validateIcoHeader(bytes, relPath);
    }
    manifestFiles[relPath] = meta;
  }

  const manifest = {
    sourceHash,
    files: manifestFiles,
  };
  await NodeFSP.writeFile(ASSETS_MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  process.stdout.write(
    `Applied elements branding (${textTargets.length} text targets, ${binaries.length} icon binaries).\n`,
  );
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const checkOnly = args.has("--check");
  const brandRaw = await NodeFSP.readFile(BRAND_JSON_PATH, "utf8");
  const brand = JSON.parse(brandRaw);
  const sourceHash = await computeSourceHash(brandRaw);
  const textTargets = await computeTextTargets(brand);

  if (checkOnly) {
    await runCheck(textTargets, sourceHash);
    return;
  }
  await runApply(textTargets, brand, sourceHash);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
