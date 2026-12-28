// 纯 Node.js 生成 256×256 PNG 与多尺寸 ICO 桌面图标（零外部依赖）。
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.join(dir, 'assets');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 4, 'ascii');
  const body = Buffer.concat([head.subarray(4), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head, data, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const s = size;
  const r = s * 0.23;
  const cx = s / 2;
  const cy = s / 2;

  function setPixel(x, y, red, green, blue, alpha) {
    if (x < 0 || y < 0 || x >= s || y >= s || alpha <= 0) return;
    const i = (y * s + x) * 4;
    const a = alpha / 255;
    const da = buf[i + 3] / 255;
    const outA = a + da * (1 - a);
    if (outA <= 0) return;
    buf[i] = Math.round((red * a + buf[i] * da * (1 - a)) / outA);
    buf[i + 1] = Math.round((green * a + buf[i + 1] * da * (1 - a)) / outA);
    buf[i + 2] = Math.round((blue * a + buf[i + 2] * da * (1 - a)) / outA);
    buf[i + 3] = Math.round(outA * 255);
  }

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      // Rounded square SDF
      const px = Math.abs(x + 0.5 - cx) - (s * 0.46 - r);
      const py = Math.abs(y + 0.5 - cy) - (s * 0.46 - r);
      const dist = Math.hypot(Math.max(px, 0), Math.max(py, 0)) + Math.min(Math.max(px, py), 0) - r;
      if (dist <= 1) {
        const aa = Math.max(0, Math.min(1, 0.7 - dist));
        const t = (x + y) / (2 * s);
        const red = Math.round(14 + 12 * t);
        const green = Math.round(23 + 30 * t);
        const blue = Math.round(38 + 52 * t);
        setPixel(x, y, red, green, blue, Math.round(aa * 255));
        // Subtle blue border ring
        if (dist > -s * 0.04) {
          setPixel(x, y, 56, 189, 248, Math.round(aa * 165));
        }
      }
    }
  }

  // Draw crisp shopping bag silhouette + handle in tech-blue / white
  const bagTop = Math.round(s * 0.36);
  const bagBottom = Math.round(s * 0.78);
  const bagHalfWTop = s * 0.27;
  const bagHalfWBot = s * 0.23;
  for (let y = bagTop; y <= bagBottom; y++) {
    const f = (y - bagTop) / Math.max(1, bagBottom - bagTop);
    const hw = bagHalfWTop + (bagHalfWBot - bagHalfWTop) * f;
    for (let x = Math.floor(cx - hw); x <= Math.ceil(cx + hw); x++) {
      const border = x - (cx - hw) < s * 0.055 || (cx + hw) - x < s * 0.055 || y - bagTop < s * 0.055 || bagBottom - y < s * 0.055;
      if (border) {
        setPixel(x, y, 56, 189, 248, 255);
      } else {
        setPixel(x, y, 56, 189, 248, 42);
      }
    }
  }

  // Bag handle arc
  const hCx = cx;
  const hCy = s * 0.36;
  const hR = s * 0.135;
  const hThick = s * 0.032;
  for (let y = Math.floor(hCy - hR - hThick - 2); y <= Math.ceil(hCy); y++) {
    for (let x = Math.floor(hCx - hR - hThick - 2); x <= Math.ceil(hCx + hR + hThick + 2); x++) {
      const d = Math.abs(Math.hypot(x + 0.5 - hCx, y + 0.5 - hCy) - hR);
      if (d <= hThick) {
        const aa = Math.max(0, Math.min(1, (hThick - d) * 1.4));
        setPixel(x, y, 248, 250, 252, Math.round(aa * 255));
      }
    }
  }

  // Center warm-amber rebate dot/coin inside bag
  const coinY = s * 0.57;
  const coinR = s * 0.085;
  for (let y = Math.floor(coinY - coinR - 2); y <= Math.ceil(coinY + coinR + 2); y++) {
    for (let x = Math.floor(cx - coinR - 2); x <= Math.ceil(cx + coinR + 2); x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - coinY);
      if (d <= coinR) {
        const aa = Math.max(0, Math.min(1, coinR - d + 0.5));
        setPixel(x, y, 251, 146, 60, Math.round(aa * 255));
      }
    }
  }

  return encodePng(size, size, buf);
}

function encodeIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(count, 4);

  const entries = [];
  let offset = 6 + count * 16;
  for (const { size, png } of pngBuffers) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e[2] = 0;
    e[3] = 0;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...pngBuffers.map(x => x.png)]);
}

await fs.mkdir(assetsDir, { recursive: true });
const png256 = renderIcon(256);
const png64 = renderIcon(64);
const png32 = renderIcon(32);
await fs.writeFile(path.join(assetsDir, 'icon.png'), png256);
await fs.writeFile(path.join(assetsDir, 'tray.png'), png32);
await fs.writeFile(path.join(assetsDir, 'icon.ico'), encodeIco([
  { size: 32, png: png32 },
  { size: 64, png: png64 },
  { size: 256, png: png256 },
]));
console.log('Desktop icons generated in', assetsDir);
