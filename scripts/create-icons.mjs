// Build icons from the approved crab-claw artwork; no external dependencies.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4), crc = Buffer.alloc(4);
  size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, crc]);
}
// The checked-in master is a non-interlaced 8-bit RGBA PNG.
const source = fs.readFileSync(`${root}/media/claw-chrome-concept.png`);
if (source.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
    || source[24] !== 8 || source[25] !== 6 || source[28] !== 0) {
  throw new Error('Icon master must be a non-interlaced 8-bit RGBA PNG.');
}
const width = source.readUInt32BE(16), height = source.readUInt32BE(20);
const compressed = [];
for (let pos = 8; pos < source.length;) {
  const length = source.readUInt32BE(pos);
  if (source.toString('ascii', pos + 4, pos + 8) === 'IDAT') {
    compressed.push(source.subarray(pos + 8, pos + 8 + length));
  }
  pos += length + 12;
}
const scanlines = zlib.inflateSync(Buffer.concat(compressed));
const stride = width * 4;
if (scanlines.length !== (stride + 1) * height) throw new Error('Invalid PNG scanlines.');
const pixels = Buffer.alloc(stride * height);
function paeth(a, b, c) {
  const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
  return da <= db && da <= dc ? a : db <= dc ? b : c;
}
for (let y = 0; y < height; y++) {
  const filter = scanlines[y * (stride + 1)];
  if (filter > 4) throw new Error('Unknown PNG filter.');
  for (let x = 0; x < stride; x++) {
    const index = y * stride + x;
    const left = x >= 4 ? pixels[index - 4] : 0;
    const up = y ? pixels[index - stride] : 0;
    const upperLeft = y && x >= 4 ? pixels[index - stride - 4] : 0;
    const prediction = [0, left, up, Math.floor((left + up) / 2), paeth(left, up, upperLeft)][filter];
    pixels[index] = (scanlines[y * (stride + 1) + x + 1] + prediction) & 255;
  }
}
// Trim unused transparency, then fit the complete claw into a padded square.
let minX = width, minY = height, maxX = -1, maxY = -1;
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  if (pixels[(y * width + x) * 4 + 3] < 16) continue;
  minX = Math.min(minX, x); minY = Math.min(minY, y);
  maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
}
if (maxX < 0) throw new Error('Icon master is empty.');
const edge = Math.max(maxX - minX + 1, maxY - minY + 1) / 0.9;
const originX = (minX + maxX + 1 - edge) / 2;
const originY = (minY + maxY + 1 - edge) / 2;
function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const x0 = originX + x * edge / size, x1 = originX + (x + 1) * edge / size;
    const y0 = originY + y * edge / size, y1 = originY + (y + 1) * edge / size;
    const sums = [0, 0, 0];
    let alpha = 0;
    // Area resampling with premultiplied alpha keeps small icons readable
    // without dark fringes around transparent edges.
    for (let sy = Math.max(0, Math.floor(y0)); sy < Math.min(height, Math.ceil(y1)); sy++) {
      for (let sx = Math.max(0, Math.floor(x0)); sx < Math.min(width, Math.ceil(x1)); sx++) {
        const weight = (Math.min(sx + 1, x1) - Math.max(sx, x0))
          * (Math.min(sy + 1, y1) - Math.max(sy, y0));
        const index = (sy * width + sx) * 4;
        const a = pixels[index + 3] * weight;
        alpha += a;
        for (let k = 0; k < 3; k++) sums[k] += pixels[index + k] * a;
      }
    }
    const out = y * (size * 4 + 1) + 1 + x * 4;
    for (let k = 0; k < 3; k++) raw[out + k] = alpha ? Math.round(sums[k] / alpha) : 0;
    raw[out + 3] = Math.round(alpha / ((x1 - x0) * (y1 - y0)));
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const size of [16, 48, 128]) fs.writeFileSync(`${root}/extension/icons/icon${size}.png`, png(size));
const markPath = `${root}/extension/mark.js`;
fs.writeFileSync(markPath, fs.readFileSync(markPath, 'utf8').replace(/const AVATAR_B64 = '[^']*';/, `const AVATAR_B64 = '${png(64).toString('base64')}';`));
console.log('Generated MoClaw icons and embedded page mark.');
