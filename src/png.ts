/**
 * Just enough PNG to turn the plugin's player faces (8x8) and server icon (64x64) into small
 * XPM sprites: zlib inflate, scanline filters, every colour type, no interlacing.
 *
 * Apps cannot upload assets to the Bar, so images that arrive at runtime are drawn as inline
 * XPM2 bitmaps instead, which allow at most 32 colours.
 */

import type { Sprite } from "./sprites";

/** Largest image decoded, in pixels: a 64x64 server icon fits, with room to spare. */
const MAX_PIXELS = 128 * 128;

export interface Rgba {
  width: number;
  height: number;
  /** Four bytes per pixel, rows top to bottom. */
  data: Uint8Array;
}

/**
 * Decodes a PNG one row at a time: `onRow` gets each row as RGBA, in a buffer that is reused
 * for the next row, and the image's height. Throws on anything malformed, interlaced, or larger than MAX_PIXELS.
 *
 * The runtime is an interpreter, so the loops are specialised by filter and colour type, and
 * no full-size RGBA copy is ever made.
 */
export function readPng(png: Uint8Array, onRow: (y: number, row: Uint8Array, height: number) => void): void {
  const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (png[i] !== SIGNATURE[i]) throw new Error("not a PNG");
  let pos = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = 0;
  let palette: Uint8Array | null = null;
  let alpha: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let idatLength = 0;
  while (pos + 8 <= png.length) {
    const length = u32(png, pos);
    const name = String.fromCharCode(png[pos + 4], png[pos + 5], png[pos + 6], png[pos + 7]);
    const body = png.subarray(pos + 8, pos + 8 + length);
    if (body.length !== length) throw new Error("truncated PNG");
    pos += 12 + length;
    if (name === "IHDR") {
      width = u32(body, 0);
      height = u32(body, 4);
      depth = body[8];
      type = body[9];
      if (body[12] !== 0) throw new Error("interlaced PNG");
      if (width === 0 || height === 0 || width * height > MAX_PIXELS) throw new Error("PNG too large");
    } else if (name === "PLTE") {
      palette = body;
    } else if (name === "tRNS") {
      alpha = body;
    } else if (name === "IDAT") {
      idat.push(body);
      idatLength += length;
    } else if (name === "IEND") {
      break;
    }
  }
  if (width === 0) throw new Error("PNG without IHDR");
  const channels = [1, 0, 3, 1, 2, 0, 4][type];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth) || (type === 3 && palette === null) ||
      (type !== 0 && type !== 3 && depth < 8) || (type === 3 && depth > 8)) {
    throw new Error("unsupported PNG");
  }
  let compressed = idat[0];
  if (idat.length !== 1) {
    compressed = new Uint8Array(idatLength);
    let at = 0;
    for (const part of idat) {
      compressed.set(part, at);
      at += part.length;
    }
  }
  const stride = Math.ceil((width * channels * depth) / 8);
  const bpp = Math.max(1, (channels * depth) >> 3);
  const raw = inflate(compressed.subarray(2), height * (stride + 1));
  const out = new Uint8Array(width * 4);
  const max = (1 << depth) - 1;
  const scale = depth < 8 ? 255 / max : 1;
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1;
    unfilter(raw, row, y > 0 ? row - stride - 1 : -1, stride, bpp, raw[row - 1]);
    if (type === 6 && depth === 8) {
      onRow(y, raw.subarray(row, row + width * 4), height);
      continue;
    }
    for (let x = 0, o = 0; x < width; x++, o += 4) {
      if (depth === 8) {
        const i = row + x * channels;
        if (type === 2) {
          out[o] = raw[i];
          out[o + 1] = raw[i + 1];
          out[o + 2] = raw[i + 2];
          out[o + 3] = 255;
        } else if (type === 3) {
          const p = raw[i];
          setIndexed(out, o, palette as Uint8Array, alpha, p);
        } else {
          out[o] = out[o + 1] = out[o + 2] = raw[i];
          out[o + 3] = type === 4 ? raw[i + 1] : 255;
        }
      } else if (depth === 16) {
        // 16-bit samples keep their high byte.
        const i = row + x * channels * 2;
        const grey = type === 0 || type === 4;
        out[o] = raw[i];
        out[o + 1] = grey ? raw[i] : raw[i + 2];
        out[o + 2] = grey ? raw[i] : raw[i + 4];
        out[o + 3] = type === 4 ? raw[i + 2] : type === 6 ? raw[i + 6] : 255;
      } else {
        // 1, 2 or 4 bits: palette indices or grey levels, packed from the high bit.
        const bit = x * depth;
        const v = (raw[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
        if (type === 3) {
          setIndexed(out, o, palette as Uint8Array, alpha, v);
        } else {
          out[o] = out[o + 1] = out[o + 2] = v * scale;
          out[o + 3] = 255;
        }
      }
    }
    onRow(y, out, height);
  }
}

/** Decodes a whole PNG into RGBA. */
export function decodePng(png: Uint8Array): Rgba {
  let image: Rgba | null = null;
  readPng(png, (y, row, height) => {
    image ??= { width: row.length / 4, height, data: new Uint8Array(row.length * height) };
    image.data.set(row, y * row.length);
  });
  return image as unknown as Rgba;
}

/**
 * Decodes a PNG straight into a `size`x`size` sprite, averaging each box of pixels with
 * premultiplied alpha, so transparent edges do not bleed dark fringes. Mostly transparent
 * pixels become off LEDs, and colour precision drops until the palette has at most 31 colours.
 */
export function pngSprite(png: Uint8Array, size: number): Sprite {
  const sums = new Float64Array(size * size * 4);
  const counts = new Uint16Array(size * size);
  let columns: Uint8Array | null = null;
  readPng(png, (y, row, height) => {
    const width = row.length / 4;
    if (columns === null) {
      columns = new Uint8Array(width);
      for (let x = 0; x < width; x++) columns[x] = Math.min(size - 1, Math.floor((x * size) / width));
    }
    const base = Math.min(size - 1, Math.floor((y * size) / height)) * size;
    for (let x = 0, o = 0; x < width; x++, o += 4) {
      const cell = base + columns[x];
      counts[cell]++;
      const a = row[o + 3];
      if (a === 0) continue;
      const s = cell * 4;
      sums[s] += row[o] * a;
      sums[s + 1] += row[o + 1] * a;
      sums[s + 2] += row[o + 2] * a;
      sums[s + 3] += a;
    }
  });
  const pixels: number[] = [];
  for (let cell = 0; cell < size * size; cell++) {
    const s = cell * 4;
    const a = sums[s + 3];
    pixels.push(counts[cell] === 0 || a / counts[cell] < 128
      ? -1
      : (Math.round(sums[s] / a) << 16) | (Math.round(sums[s + 1] / a) << 8) | Math.round(sums[s + 2] / a));
  }
  return quantize(pixels, size);
}

/**
 * The sprite for `size`x`size` packed RGB pixels (-1 for transparent), with at most 31 colours,
 * by median cut: the group of pixels spanning the widest range in one channel is split at its
 * median until there are 31 groups, and each group gets its average colour. An image with fewer
 * colours keeps them exactly.
 */
function quantize(pixels: number[], size: number): Sprite {
  const channel = (p: number, shift: number) => (p >> shift) & 0xff;
  const opaque: number[] = [];
  pixels.forEach((p, i) => p >= 0 && opaque.push(i));
  const groups: number[][] = opaque.length > 0 ? [opaque] : [];
  while (groups.length < SYMBOLS.length) {
    let widest = -1;
    let widestRange = 0;
    let widestShift = 0;
    groups.forEach((group, g) => {
      for (const shift of [16, 8, 0]) {
        let min = 255;
        let max = 0;
        for (const i of group) {
          const v = channel(pixels[i], shift);
          if (v < min) min = v;
          if (v > max) max = v;
        }
        if (max - min > widestRange) [widest, widestRange, widestShift] = [g, max - min, shift];
      }
    });
    if (widest < 0) break; // every group is a single colour
    const value = (i: number) => channel(pixels[i], widestShift);
    const group = groups[widest].sort((x, y) => value(x) - value(y));
    // Cut where the value changes nearest the median, so one colour never ends up on both sides.
    const median = value(group[group.length >> 1]);
    let cut = group.findIndex((i) => value(i) >= median);
    if (cut === 0) cut = group.findIndex((i) => value(i) > median);
    groups.splice(widest, 1, group.slice(0, cut), group.slice(cut));
  }
  const palette: Record<string, string> = {};
  const symbols: string[] = new Array(pixels.length).fill(".");
  groups.forEach((group, g) => {
    const average = (shift: number) => Math.round(group.reduce((sum, i) => sum + channel(pixels[i], shift), 0) / group.length);
    palette[SYMBOLS[g]] = "#" + ((1 << 24) | (average(16) << 16) | (average(8) << 8) | average(0)).toString(16).slice(1);
    for (const i of group) symbols[i] = SYMBOLS[g];
  });
  const rows: string[] = [];
  for (let y = 0; y < size; y++) rows.push(symbols.slice(y * size, (y + 1) * size).join(""));
  return { palette, rows };
}

function setIndexed(out: Uint8Array, o: number, palette: Uint8Array, alpha: Uint8Array | null, index: number): void {
  out[o] = palette[index * 3];
  out[o + 1] = palette[index * 3 + 1];
  out[o + 2] = palette[index * 3 + 2];
  out[o + 3] = alpha !== null && index < alpha.length ? alpha[index] : 255;
}

/** Palette symbols for decoded images; `.` stays transparent. 31 colours plus `.` make 32. */
const SYMBOLS = "abcdefghijklmnopqrstuvwxyzABCDE";

function u32(bytes: Uint8Array, pos: number): number {
  return ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0;
}

/**
 * Reverses one scanline's filter in place: the row's bytes start at `row`, the previous row's
 * at `prev` (-1 for the first row). Uint8Array stores wrap modulo 256 by themselves.
 */
function unfilter(raw: Uint8Array, row: number, prev: number, stride: number, bpp: number, filter: number): void {
  const end = row + stride;
  if (filter === 0) return;
  if (filter === 1) {
    for (let i = row + bpp; i < end; i++) raw[i] += raw[i - bpp];
  } else if (filter === 2) {
    if (prev < 0) return;
    for (let i = row, j = prev; i < end; i++, j++) raw[i] += raw[j];
  } else if (filter === 3) {
    for (let i = row; i < row + bpp && i < end; i++) raw[i] += prev < 0 ? 0 : raw[prev + i - row] >> 1;
    for (let i = row + bpp; i < end; i++) raw[i] += (raw[i - bpp] + (prev < 0 ? 0 : raw[prev + i - row])) >> 1;
  } else if (filter === 4) {
    if (prev < 0) {
      // Without a row above, Paeth picks the left neighbour.
      for (let i = row + bpp; i < end; i++) raw[i] += raw[i - bpp];
      return;
    }
    for (let i = row; i < row + bpp && i < end; i++) raw[i] += raw[prev + i - row];
    for (let i = row + bpp, j = prev + bpp; i < end; i++, j++) {
      const left = raw[i - bpp];
      const up = raw[j];
      const upLeft = raw[j - bpp];
      const pa = up > upLeft ? up - upLeft : upLeft - up;
      const pb = left > upLeft ? left - upLeft : upLeft - left;
      const pc = left + up - upLeft - upLeft;
      const pcAbs = pc < 0 ? -pc : pc;
      raw[i] += pa <= pb && pa <= pcAbs ? left : pb <= pcAbs ? up : upLeft;
    }
  } else {
    throw new Error("bad PNG filter");
  }
}

// ------------------------------------------------------------------ inflate (RFC 1951)

interface Huffman {
  counts: Uint16Array;
  symbols: Uint16Array;
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073,
  4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function huffman(lengths: ArrayLike<number>, n: number): Huffman {
  const counts = new Uint16Array(16);
  const symbols = new Uint16Array(n);
  for (let i = 0; i < n; i++) counts[lengths[i]]++;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  for (let i = 1; i < 16; i++) offsets[i] = offsets[i - 1] + counts[i - 1];
  for (let i = 0; i < n; i++) if (lengths[i]) symbols[offsets[lengths[i]]++] = i;
  return { counts, symbols };
}

/** Inflates a raw deflate stream into exactly `size` bytes; throws if it does not fit. */
export function inflate(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let outPos = 0;
  let pos = 0;
  let bitBuf = 0;
  let bitCount = 0;

  const bits = (n: number): number => {
    while (bitCount < n) {
      if (pos >= src.length) throw new Error("truncated deflate stream");
      bitBuf |= src[pos++] << bitCount;
      bitCount += 8;
    }
    const v = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCount -= n;
    return v;
  };
  const decode = (h: Huffman): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const count = h.counts[len];
      if (code - first < count) return h.symbols[index + code - first];
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error("bad deflate code");
  };

  let fixedLit: Huffman | null = null;
  let fixedDist: Huffman | null = null;
  for (let last = 0; !last; ) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuf = 0;
      bitCount = 0;
      if (pos + 4 > src.length) throw new Error("truncated deflate stream");
      const len = src[pos] | (src[pos + 1] << 8);
      pos += 4;
      if (pos + len > src.length || outPos + len > size) throw new Error("bad stored block");
      out.set(src.subarray(pos, pos + len), outPos);
      pos += len;
      outPos += len;
      continue;
    }
    let lit: Huffman;
    let dist: Huffman;
    if (type === 1) {
      if (fixedLit === null || fixedDist === null) {
        const l = new Uint8Array(288);
        l.fill(8, 0, 144);
        l.fill(9, 144, 256);
        l.fill(7, 256, 280);
        l.fill(8, 280, 288);
        fixedLit = huffman(l, 288);
        fixedDist = huffman(new Uint8Array(30).fill(5), 30);
      }
      lit = fixedLit;
      dist = fixedDist;
    } else if (type === 2) {
      const hlit = bits(5) + 257;
      const hdist = bits(5) + 1;
      const hclen = bits(4) + 4;
      const codeLengths = new Uint8Array(19);
      for (let i = 0; i < hclen; i++) codeLengths[CODE_ORDER[i]] = bits(3);
      const codes = huffman(codeLengths, 19);
      const lengths = new Uint8Array(hlit + hdist);
      for (let i = 0; i < hlit + hdist; ) {
        const sym = decode(codes);
        if (sym < 16) {
          lengths[i++] = sym;
          continue;
        }
        let repeat: number;
        let value = 0;
        if (sym === 16) {
          if (i === 0) throw new Error("bad deflate lengths");
          value = lengths[i - 1];
          repeat = 3 + bits(2);
        } else if (sym === 17) {
          repeat = 3 + bits(3);
        } else {
          repeat = 11 + bits(7);
        }
        if (i + repeat > hlit + hdist) throw new Error("bad deflate lengths");
        while (repeat--) lengths[i++] = value;
      }
      lit = huffman(lengths, hlit);
      dist = huffman(lengths.subarray(hlit), hdist);
    } else {
      throw new Error("bad deflate block");
    }
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) {
        if (outPos >= size) throw new Error("deflate output too large");
        out[outPos++] = sym;
      } else if (sym === 256) {
        break;
      } else {
        const li = sym - 257;
        if (li >= 29) throw new Error("bad deflate length");
        const len = LENGTH_BASE[li] + bits(LENGTH_EXTRA[li]);
        const di = decode(dist);
        if (di >= 30) throw new Error("bad deflate distance");
        const back = DIST_BASE[di] + bits(DIST_EXTRA[di]);
        if (back > outPos || outPos + len > size) throw new Error("bad deflate distance");
        for (let k = 0; k < len; k++, outPos++) out[outPos] = out[outPos - back];
      }
    }
  }
  if (outPos !== size) throw new Error("deflate output too small");
  return out;
}
