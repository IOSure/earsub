import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../public/icons');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sdfRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sampleColor(u, v) {
  // Normalized 0..128 coordinate space matching assets/icon.svg
  const x = u * 128;
  const y = v * 128;

  // Background rounded square
  const bgDist = sdfRoundRect(x, y, 64, 64, 58, 58, 28);
  if (bgDist > 0.6) return [0, 0, 0, 0];
  const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist));

  // Teal gradient (#0F766E -> #115E59)
  const t = Math.max(0, Math.min(1, (u + v) * 0.5));
  let r = 15 + (17 - 15) * t;
  let g = 118 + (94 - 118) * t;
  let b = 110 + (89 - 110) * t;

  const blendOver = (fr, fg, fb, fa) => {
    r = fr * fa + r * (1 - fa);
    g = fg * fa + g * (1 - fa);
    b = fb * fa + b * (1 - fa);
  };

  // Headphone arch: circle centered at (64, 58) radius 32, top half + short legs down to y=68
  const dx = x - 64;
  const dy = y - 58;
  let archDist = 999;
  if (y <= 58) {
    archDist = Math.abs(Math.hypot(dx, dy) - 32) - 4.3;
  } else if (y <= 69) {
    archDist = Math.min(Math.abs(x - 32), Math.abs(x - 96)) - 4.3;
  }
  if (archDist < 0.8) {
    blendOver(240, 253, 250, Math.max(0, Math.min(1, 0.5 - archDist)));
  }

  // Left & Right ear cups
  const leftCup = sdfRoundRect(x, y, 31.5, 77, 7.5, 15, 7.5);
  const rightCup = sdfRoundRect(x, y, 96.5, 77, 7.5, 15, 7.5);
  const cupDist = Math.min(leftCup, rightCup);
  if (cupDist < 0.8) {
    blendOver(240, 253, 250, Math.max(0, Math.min(1, 0.5 - cupDist)));
  }

  // Acoustic soundwave bars
  const barL = sdfRoundRect(x, y, 52, 77, 3.2, 11, 3.2);
  const barR = sdfRoundRect(x, y, 76, 77, 3.2, 15, 3.2);
  const barSide = Math.min(barL, barR);
  if (barSide < 0.8) {
    blendOver(94, 234, 212, Math.max(0, Math.min(1, 0.5 - barSide)));
  }

  const barMid = sdfRoundRect(x, y, 64, 76, 3.3, 22, 3.3);
  if (barMid < 0.8) {
    blendOver(255, 255, 255, Math.max(0, Math.min(1, 0.5 - barMid)));
  }

  return [r, g, b, bgAlpha * 255];
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 4; // 4x4 supersampling for razor-sharp edges
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / size;
          const v = (y + (sy + 0.5) / samples) / size;
          const [cr, cg, cb, ca] = sampleColor(u, v);
          sr += cr * (ca / 255);
          sg += cg * (ca / 255);
          sb += cb * (ca / 255);
          sa += ca;
        }
      }
      const n = samples * samples;
      const outA = sa / n;
      const idx = (y * size + x) * 4;
      if (outA > 0.01) {
        const inv = 255 / sa;
        rgba[idx] = Math.round(sr * inv);
        rgba[idx + 1] = Math.round(sg * inv);
        rgba[idx + 2] = Math.round(sb * inv);
        rgba[idx + 3] = Math.round(outA);
      }
    }
  }
  return encodePng(size, size, rgba);
}

for (const size of [16, 32, 48, 128]) {
  const png = renderIcon(size);
  fs.writeFileSync(path.join(outDir, `icon${size}.png`), png);
}
console.log('Generated EarSub PNG icons (16, 32, 48, 128).');
