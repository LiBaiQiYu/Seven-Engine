import { describe, expect, it } from 'vitest';
import { encodeHdr, parseHdr } from '@ure/assets';

describe('Radiance .hdr (RGBE) parser & encoder (ADR-0092)', () => {
  it('round-trips high-dynamic-range RLE scanlines accurately', () => {
    const width = 16;
    const height = 8;
    const pixels = new Float32Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        pixels[o] = x < 4 ? 0 : x < 10 ? 0.45 : 14.25;
        pixels[o + 1] = y * 0.25 + 0.01;
        pixels[o + 2] = x === 15 ? 42.0 : 0.125;
        pixels[o + 3] = 1;
      }
    }

    const encoded = encodeHdr({ width, height, data: pixels }, { rle: true });
    const decoded = parseHdr(encoded);

    expect(decoded.width).toBe(width);
    expect(decoded.height).toBe(height);
    expect(decoded.data.length).toBe(width * height * 4);

    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      for (let c = 0; c < 3; c++) {
        const expected = pixels[o + c] ?? 0;
        const actual = decoded.data[o + c] ?? 0;
        if (expected === 0) {
          expect(actual).toBe(0);
        } else {
          // RGBE shared 8-bit mantissa has ~1% quantization tolerance for dominant channel
          expect(Math.abs(actual - expected)).toBeLessThanOrEqual(
            Math.max(0.02, expected * 0.04, (pixels[o] ?? 0) * 0.01, (pixels[o + 2] ?? 0) * 0.01),
          );
        }
      }
      expect(decoded.data[o + 3]).toBe(1);
    }
  });

  it('round-trips uncompressed RGBE scanlines accurately', () => {
    const width = 6;
    const height = 4;
    const pixels = new Float32Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      pixels[o] = 1.5;
      pixels[o + 1] = 3.25;
      pixels[o + 2] = 0.5;
      pixels[o + 3] = 1;
    }

    const encoded = encodeHdr({ width, height, data: pixels }, { rle: false });
    const decoded = parseHdr(encoded);
    expect(decoded.width).toBe(width);
    expect(decoded.height).toBe(height);
    expect(decoded.data[0]).toBeCloseTo(1.5, 1);
    expect(decoded.data[1]).toBeCloseTo(3.25, 1);
    expect(decoded.data[2]).toBeCloseTo(0.5, 1);
  });

  it('respects EXPOSURE header scaling', () => {
    const base = encodeHdr(
      { width: 4, height: 2, data: new Float32Array(4 * 2 * 4).fill(2.0) },
      { rle: false },
    );
    const text = new TextDecoder().decode(base);
    const withExposure = text.replace(
      'FORMAT=32-bit_rle_rgbe\n',
      'FORMAT=32-bit_rle_rgbe\nEXPOSURE=2.0\n',
    );
    const headerEnd = text.indexOf('\n\n') + 2;
    const newHeader = new TextEncoder().encode(
      withExposure.slice(0, withExposure.indexOf('\n\n') + 2),
    );
    const body = base.subarray(headerEnd);
    const combined = new Uint8Array(newHeader.length + body.length);
    combined.set(newHeader, 0);
    combined.set(body, newHeader.length);

    const decoded = parseHdr(combined);
    expect(decoded.exposure).toBeCloseTo(2.0, 5);
    expect(decoded.data[0]).toBeCloseTo(1.0, 1);
  });

  it('rejects invalid headers and truncated payloads', () => {
    expect(() => parseHdr(new TextEncoder().encode('NOT_A_RADIANCE_FILE\n\n'))).toThrow();
    const valid = encodeHdr({ width: 8, height: 4, data: new Float32Array(8 * 4 * 4).fill(1) });
    expect(() => parseHdr(valid.subarray(0, valid.length - 10))).toThrow();
  });
});
