// Bundles the extension into dist/ (load that folder in chrome://extensions → "Load unpacked").
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import * as esbuild from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const watch = process.argv.includes("--watch");

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "icons"), { recursive: true });
copyFileSync(join(root, "manifest.json"), join(dist, "manifest.json"));
copyFileSync(join(root, "src/popup/popup.html"), join(dist, "popup.html"));
for (const size of [16, 32, 48, 128]) writeFileSync(join(dist, "icons", `${size}.png`), icon(size));

const options = {
  entryPoints: {
    page: join(root, "src/page/main.ts"),
    bridge: join(root, "src/content/bridge.ts"),
    popup: join(root, "src/popup/popup.ts"),
    background: join(root, "src/background.ts"),
    "investing-hook": join(root, "src/investing/hook.ts"),
    "investing-bridge": join(root, "src/investing/bridge.ts"),
  },
  outdir: dist,
  bundle: true,
  // the strategy + alert core is shared with the web app
  alias: { "@trend/core": join(root, "../frontend/src/lib/trend-core") },
  // one stamp per build: the popup compares it with the chart's script to spot a tab still running an old build
  define: { __BUILD__: JSON.stringify(new Date().toISOString()) },
  format: "iife",
  target: "chrome120",
  legalComments: "none",
  logLevel: "info",
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
  console.log(`\nBuilt ${dist}\nLoad it: chrome://extensions → Developer mode → Load unpacked → pick that folder.`);
}

/** The toolbar icon: an amber tile with a rising zig-zag, drawn into a PNG without dependencies. */
function icon(n) {
  const px = Buffer.alloc(n * n * 4);
  const path = [[0.18, 0.72], [0.4, 0.5], [0.56, 0.62], [0.82, 0.3]].map(([x, y]) => [x * n, y * n]);
  const w = Math.max(1.2, n * 0.09);
  const segDist = (x, y, [ax, ay], [bx, by]) => {
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  };
  const r = n * 0.22;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const cx = x + 0.5, cy = y + 0.5;
      const qx = Math.max(r - cx, 0, cx - (n - r)), qy = Math.max(r - cy, 0, cy - (n - r));
      const inside = Math.hypot(qx, qy) <= r;
      const i = (y * n + x) * 4;
      if (!inside) continue;
      let d = Infinity;
      for (let k = 0; k < path.length - 1; k++) d = Math.min(d, segDist(cx, cy, path[k], path[k + 1]));
      const line = Math.max(0, Math.min(1, w / 2 + 0.5 - d));
      const bg = [232, 140, 36];
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(bg[c] * (1 - line) + 255 * line);
      px[i + 3] = 255;
    }
  }
  const raw = Buffer.alloc((n * 4 + 1) * n);
  for (let y = 0; y < n; y++) px.copy(raw, y * (n * 4 + 1) + 1, y * n * 4, (y + 1) * n * 4);
  const crcTable = Array.from({ length: 256 }, (_, k) => {
    let c = k;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(n, 0);
  ihdr.writeUInt32BE(n, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
