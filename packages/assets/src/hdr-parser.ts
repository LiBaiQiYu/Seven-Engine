/**
 * Radiance `.hdr` (RGBE) parser and encoder outputting linear RGBA Float32Array (ADR-0092).
 * Supports standard adaptive RLE (`[2, 2, wHi, wLo]`) and uncompressed RGBE scanlines.
 */

export interface HdrImageData {
  readonly width: number;
  readonly height: number;
  /** Linear HDR RGBA pixels (`width * height * 4` floats, alpha = `1.0`). */
  readonly data: Float32Array;
  readonly exposure: number;
  readonly gamma: number;
}

function readAsciiLine(bytes: Uint8Array, state: { offset: number }): string | null {
  if (state.offset >= bytes.length) return null;
  let end = state.offset;
  while (end < bytes.length && bytes[end] !== 0x0a) end++;
  let lineEnd = end;
  if (lineEnd > state.offset && bytes[lineEnd - 1] === 0x0d) lineEnd--;
  let out = '';
  for (let i = state.offset; i < lineEnd; i++) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  state.offset = end < bytes.length ? end + 1 : bytes.length;
  return out;
}

function decodeRgbePixel(
  r: number,
  g: number,
  b: number,
  e: number,
  out: Float32Array,
  dstOffset: number,
  invExposure: number,
): void {
  if (e === 0) {
    out[dstOffset] = 0;
    out[dstOffset + 1] = 0;
    out[dstOffset + 2] = 0;
    out[dstOffset + 3] = 1;
    return;
  }
  const scale = Math.pow(2, e - 136) * invExposure;
  out[dstOffset] = r * scale;
  out[dstOffset + 1] = g * scale;
  out[dstOffset + 2] = b * scale;
  out[dstOffset + 3] = 1;
}

/** Parse a Radiance `.hdr` (RGBE) binary buffer into linear RGBA Float32Array. */
export function parseHdr(input: ArrayBuffer | Uint8Array): HdrImageData {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const state = { offset: 0 };

  const magic = readAsciiLine(bytes, state);
  if (!magic || (!magic.startsWith('#?RADIANCE') && !magic.startsWith('#?RGBE'))) {
    throw new Error('Invalid HDR file: missing #?RADIANCE or #?RGBE header.');
  }

  let exposure = 1;
  let gamma = 1;
  let formatOk = false;

  while (true) {
    const line = readAsciiLine(bytes, state);
    if (line === null) throw new Error('Invalid HDR file: unexpected EOF in header.');
    if (line.length === 0) break;
    if (line.startsWith('FORMAT=')) {
      const fmt = line.slice(7).trim();
      if (fmt !== '32-bit_rle_rgbe') {
        throw new Error(`Unsupported HDR format "${fmt}". Expected 32-bit_rle_rgbe.`);
      }
      formatOk = true;
    } else if (line.startsWith('EXPOSURE=')) {
      const val = Number.parseFloat(line.slice(9).trim());
      if (Number.isFinite(val) && val > 0) exposure *= val;
    } else if (line.startsWith('GAMMA=')) {
      const val = Number.parseFloat(line.slice(6).trim());
      if (Number.isFinite(val) && val > 0) gamma = val;
    }
  }

  if (!formatOk) {
    throw new Error('Invalid HDR file: missing FORMAT=32-bit_rle_rgbe.');
  }

  const resLine = readAsciiLine(bytes, state);
  if (!resLine) throw new Error('Invalid HDR file: missing resolution line.');
  const match = /^-Y\s+(\d+)\s+\+X\s+(\d+)$/.exec(resLine.trim());
  if (!match) {
    throw new Error(`Unsupported HDR resolution string "${resLine}". Expected "-Y <H> +X <W>".`);
  }
  const height = Number.parseInt(match[1] ?? '0', 10);
  const width = Number.parseInt(match[2] ?? '0', 10);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid HDR dimensions ${width}x${height}.`);
  }

  const out = new Float32Array(width * height * 4);
  const invExposure = 1 / exposure;
  const scanline = new Uint8Array(width * 4);

  for (let y = 0; y < height; y++) {
    if (state.offset + 4 > bytes.length) {
      throw new Error(`Truncated HDR scanline at row ${y}.`);
    }
    const b0 = bytes[state.offset] ?? 0;
    const b1 = bytes[state.offset + 1] ?? 0;
    const b2 = bytes[state.offset + 2] ?? 0;
    const b3 = bytes[state.offset + 3] ?? 0;
    const isNewRle = width >= 8 && width <= 0x7fff && b0 === 2 && b1 === 2 && (b2 & 0x80) === 0;

    if (isNewRle) {
      const encodedWidth = (b2 << 8) | b3;
      if (encodedWidth !== width) {
        throw new Error(
          `HDR RLE scanline width mismatch (${encodedWidth} !== ${width}) at row ${y}.`,
        );
      }
      state.offset += 4;
      for (let ch = 0; ch < 4; ch++) {
        let x = 0;
        while (x < width) {
          if (state.offset >= bytes.length) {
            throw new Error(`Truncated HDR RLE data at row ${y}, channel ${ch}.`);
          }
          const code = bytes[state.offset++] ?? 0;
          if (code > 128) {
            const count = code - 128;
            if (x + count > width || state.offset >= bytes.length) {
              throw new Error(`Corrupt HDR RLE run at row ${y}, channel ${ch}.`);
            }
            const val = bytes[state.offset++] ?? 0;
            for (let k = 0; k < count; k++) {
              scanline[(x + k) * 4 + ch] = val;
            }
            x += count;
          } else {
            const count = code;
            if (count === 0 || x + count > width || state.offset + count > bytes.length) {
              throw new Error(`Corrupt HDR RLE literal at row ${y}, channel ${ch}.`);
            }
            for (let k = 0; k < count; k++) {
              scanline[(x + k) * 4 + ch] = bytes[state.offset++] ?? 0;
            }
            x += count;
          }
        }
      }
      for (let x = 0; x < width; x++) {
        const s = x * 4;
        decodeRgbePixel(
          scanline[s] ?? 0,
          scanline[s + 1] ?? 0,
          scanline[s + 2] ?? 0,
          scanline[s + 3] ?? 0,
          out,
          (y * width + x) * 4,
          invExposure,
        );
      }
    } else {
      if (state.offset + width * 4 > bytes.length) {
        throw new Error(`Truncated uncompressed HDR scanline at row ${y}.`);
      }
      for (let x = 0; x < width; x++) {
        const o = state.offset;
        state.offset += 4;
        decodeRgbePixel(
          bytes[o] ?? 0,
          bytes[o + 1] ?? 0,
          bytes[o + 2] ?? 0,
          bytes[o + 3] ?? 0,
          out,
          (y * width + x) * 4,
          invExposure,
        );
      }
    }
  }

  return { width, height, data: out, exposure, gamma };
}

function encodeRgbePixel(r: number, g: number, b: number, out: Uint8Array, offset: number): void {
  const cr = Number.isFinite(r) && r > 0 ? r : 0;
  const cg = Number.isFinite(g) && g > 0 ? g : 0;
  const cb = Number.isFinite(b) && b > 0 ? b : 0;
  const maxC = Math.max(cr, cg, cb);
  if (maxC < 1e-32) {
    out[offset] = 0;
    out[offset + 1] = 0;
    out[offset + 2] = 0;
    out[offset + 3] = 0;
    return;
  }
  const exp = Math.floor(Math.log2(maxC)) + 1;
  const clampedExp = Math.max(-127, Math.min(127, exp));
  const scale = Math.pow(2, 8 - clampedExp);
  out[offset] = Math.min(255, Math.max(0, Math.floor(cr * scale)));
  out[offset + 1] = Math.min(255, Math.max(0, Math.floor(cg * scale)));
  out[offset + 2] = Math.min(255, Math.max(0, Math.floor(cb * scale)));
  out[offset + 3] = clampedExp + 128;
}

/** Encode linear RGBA Float32Array into a standard Radiance `.hdr` (RGBE) binary buffer. */
export function encodeHdr(
  image: {
    width: number;
    height: number;
    data: Float32Array;
  },
  options?: { readonly rle?: boolean | undefined },
): Uint8Array {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid HDR dimensions ${width}x${height}.`);
  }
  if (data.length < width * height * 4) {
    throw new Error('HDR data buffer is smaller than width * height * 4.');
  }
  const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\nEXPOSURE=1.0\n\n-Y ${height} +X ${width}\n`;
  const headerBytes = new Uint8Array(header.length);
  for (let i = 0; i < header.length; i++) headerBytes[i] = header.charCodeAt(i);

  const useNewRle = options?.rle !== false && width >= 8 && width <= 0x7fff;
  const chunks: Uint8Array[] = [headerBytes];
  const rowRgbe = new Uint8Array(width * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      encodeRgbePixel(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0, rowRgbe, x * 4);
    }
    if (!useNewRle) {
      chunks.push(new Uint8Array(rowRgbe));
      continue;
    }
    const rowOut: number[] = [2, 2, (width >> 8) & 0xff, width & 0xff];
    for (let ch = 0; ch < 4; ch++) {
      let x = 0;
      while (x < width) {
        const val = rowRgbe[x * 4 + ch] ?? 0;
        let run = 1;
        while (run < 127 && x + run < width && rowRgbe[(x + run) * 4 + ch] === val) run++;
        if (run >= 4) {
          rowOut.push(128 + run, val);
          x += run;
        } else {
          let lit = 1;
          while (lit < 128 && x + lit < width) {
            const cur = rowRgbe[(x + lit) * 4 + ch] ?? 0;
            if (
              x + lit + 3 < width &&
              rowRgbe[(x + lit + 1) * 4 + ch] === cur &&
              rowRgbe[(x + lit + 2) * 4 + ch] === cur &&
              rowRgbe[(x + lit + 3) * 4 + ch] === cur
            ) {
              break;
            }
            lit++;
          }
          rowOut.push(lit);
          for (let k = 0; k < lit; k++) rowOut.push(rowRgbe[(x + k) * 4 + ch] ?? 0);
          x += lit;
        }
      }
    }
    chunks.push(Uint8Array.from(rowOut));
  }

  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
