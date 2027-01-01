import { EscposWriter, resolveProfile } from './encoder';
import {
  packRasterRow,
  rasterBitImageCommands,
  rasterTextLines,
  resolveUnicodeFont,
} from './raster';
import { buildKotEscPosJob, buildReceiptEscPosJob } from '../escpos-receipt';

interface RasterCommand {
  widthBytes: number;
  widthDots: number;
  rows: number;
  data: Buffer;
}

/** Minimal GS v 0 parser so tests can inspect raw packed dots and control bytes. */
function parseRasterJob(buf: Buffer) {
  const images: RasterCommand[] = [];
  const textBytes: number[] = [];
  const commands: string[] = [];
  for (let i = 0; i < buf.length;) {
    if (
      buf[i] === 0x1d &&
      buf[i + 1] === 0x76 &&
      buf[i + 2] === 0x30 &&
      (buf
        .subarray(i + 4, i + 8)
        .equals(Buffer.from([0x30, 0x00, 0x80, 0x01])) ||
        buf
          .subarray(i + 4, i + 8)
          .equals(Buffer.from([0x48, 0x00, 0x40, 0x02])))
    ) {
      const wL = buf[i + 4];
      const wH = buf[i + 5];
      const xL = buf[i + 6];
      const xH = buf[i + 7];
      const widthBytes = wL | (wH << 8);
      const widthDots = xL | (xH << 8);
      // GS v 0 is followed by raw packed rows (no row count in this framing);
      // our chunks are bounded by the next GS v 0 header of the same head
      // width, or by the end-of-job reset. Scan raw bytes without interpreting
      // bitmap data as commands.
      let end = i + 8 + widthBytes;
      while (end < buf.length) {
        if (
          buf[end] === 0x1d &&
          buf[end + 1] === 0x76 &&
          buf[end + 2] === 0x30 &&
          (buf
            .subarray(end + 4, end + 8)
            .equals(Buffer.from([0x30, 0x00, 0x80, 0x01])) ||
            buf
              .subarray(end + 4, end + 8)
              .equals(Buffer.from([0x48, 0x00, 0x40, 0x02])))
        )
          break;
        if (
          (buf[end] === 0x1d &&
            buf[end + 1] === 0x21 &&
            buf[end + 2] === 0x00) ||
          (buf[end] === 0x1d && buf[end + 1] === 0x28 && buf[end + 2] === 0x6b)
        )
          break;
        end++;
      }
      const data = buf.subarray(i + 8, end);
      commands.push(buf.subarray(i, i + 8).toString('hex'));
      images.push({
        widthBytes,
        widthDots,
        rows: Math.floor(data.length / widthBytes),
        data: data.subarray(
          0,
          Math.floor(data.length / widthBytes) * widthBytes,
        ),
      });
      i = end;
    } else if (buf[i] === 0x1b) {
      const op = buf[i + 1];
      const len = op === 0x40 ? 2 : op === 0x70 ? 5 : 3;
      commands.push(buf.subarray(i, i + len).toString('hex'));
      i += len;
    } else if (buf[i] === 0x1d && buf[i + 1] === 0x28 && buf[i + 2] === 0x6b) {
      const paramLen = buf[i + 3] | (buf[i + 4] << 8);
      const len = 5 + paramLen;
      commands.push(buf.subarray(i, i + len).toString('hex'));
      i += len;
    } else if (buf[i] === 0x1d) {
      commands.push(buf.subarray(i, i + 3).toString('hex'));
      i += 3;
    } else {
      textBytes.push(buf[i]);
      i++;
    }
  }
  return {
    commands,
    images,
    textBytes,
    text: Buffer.from(textBytes).toString('latin1'),
  };
}

function darkDots(image: RasterCommand): number {
  let count = 0;
  for (const b of image.data) {
    for (let bit = 0; bit < 8; bit++) if (b & (0x80 >> bit)) count++;
  }
  return count;
}

const scripts = [
  ['Devanagari', 'चाय'],
  ['Devanagari greeting', 'नमस्ते'],
  ['Arabic', 'مرحبا'],
  ['Chinese', '茶'],
  ['Greek', 'καφέ'],
  ['Accented Latin', 'Café Ñandú €5'],
] as const;

describe('raster ESC/POS rendering', () => {
  it('finds a system Unicode font', () => {
    expect(resolveUnicodeFont()).not.toBeNull();
  });

  it.each([58, 80] as const)(
    'emits GS v 0 with %i mm head width in xL/xH and wL/wH',
    (mm) => {
      const expectedDots = mm === 58 ? 384 : 576;
      const out = rasterTextLines(
        ['चाय', 'नमस्ते'],
        resolveProfile({ paperWidthMm: mm, raster: true }),
      );
      const { commands, images } = parseRasterJob(out);
      expect(commands[0].startsWith('1d7630')).toBe(true);
      expect(images.length).toBeGreaterThan(0);
      for (const img of images) {
        expect(img.widthDots).toBe(expectedDots);
        expect(img.widthBytes).toBe(expectedDots / 8);
        expect(img.rows).toBeGreaterThan(0);
        expect(img.rows).toBeLessThanOrEqual(255);
        expect(img.data.length).toBe(img.rows * img.widthBytes);
      }
      expect(darkDots(images[0])).toBeGreaterThan(20);
    },
  );

  it.each(scripts)(
    'renders %s as glyphs rather than ? fallback',
    (_name, text) => {
      const profile = resolveProfile({ paperWidthMm: 80, raster: true });
      const out = rasterTextLines([text], profile);
      const { images, textBytes } = parseRasterJob(out);
      expect(images.length).toBeGreaterThan(0);
      expect(darkDots(images[0])).toBeGreaterThan(10);
      // No native text bytes (in particular no 0x3f '?') are emitted.
      expect(textBytes.filter((b) => b !== 0x0a)).toEqual([]);
    },
  );

  it('packs rows MSB-first', () => {
    const row = packRasterRow(
      new Uint8Array([
        0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
        0,
      ]),
      16,
    );
    // x=0 -> 0x80 (MSB), x=15 -> 0x01 (LSB)
    expect(row.toString('hex')).toBe('8001');
  });

  it('splits images taller than 255 rows into multiple GS v 0 commands', () => {
    const many = Array.from({ length: 40 }, (_, i) => `Line ${i} चाय`);
    const out = rasterTextLines(
      many,
      resolveProfile({ paperWidthMm: 58, raster: true }),
    );
    const { images, commands } = parseRasterJob(out);
    expect(images.length).toBeGreaterThan(1);
    expect(commands.filter((c) => c.startsWith('1d7630')).length).toBe(
      images.length,
    );
    images.forEach((img) => expect(img.rows).toBeLessThanOrEqual(255));
  });

  it('tolerates empty lines and chunk framing', () => {
    const rows = [Buffer.from([0x80, 0x00]), Buffer.from([0x00, 0x01])];
    expect(rasterBitImageCommands([], 16)).toHaveLength(0);
    expect(rasterBitImageCommands(rows, 16).toString('hex')).toBe(
      '1d7630000200100080000001',
    );
  });
});

describe('EscposWriter raster mode', () => {
  it('renders mixed non-Latin text as bit images with no unsupported chars', () => {
    const w = new EscposWriter(
      resolveProfile({ paperWidthMm: 58, raster: true }),
    );
    w.text('चाय नमस्ते مرحبا 茶 καφέ', { align: 'center', bold: true });
    const out = w.finish();
    expect(w.unsupported.size).toBe(0);
    const { commands, images, text } = parseRasterJob(out);
    expect(commands[0]).toBe('1b40'); // init only, no code-page selection
    expect(commands.some((c) => c.startsWith('1d7630'))).toBe(true);
    expect(images[0].widthDots).toBe(384);
    expect(darkDots(images[0])).toBeGreaterThan(50);
    expect(text).not.toContain('?');
    expect(text).not.toContain('Some characters could not be printed');
    expect(out.subarray(-3).toString('hex')).toBe('1d5600'); // still ends with cut
  });

  it('keeps QR commands in order with raster images', () => {
    const w = new EscposWriter(
      resolveProfile({ paperWidthMm: 80, raster: true }),
    );
    w.text('चाय');
    w.qr('https://example.test');
    w.text('茶');
    const { commands, images } = parseRasterJob(w.finish());
    const rasterIndices = commands.flatMap((c, i) =>
      c.startsWith('1d7630') ? [i] : [],
    );
    expect(rasterIndices).toHaveLength(2);
    const qrIndex = commands.findIndex((c) => c.startsWith('1d286b'));
    expect(qrIndex).toBeGreaterThan(-1);
    expect(rasterIndices[0]).toBeLessThan(qrIndex);
    expect(rasterIndices[1]).toBeGreaterThan(qrIndex);
    expect(images.every((img) => img.widthDots === 576)).toBe(true);
  });
});

describe('receipt and KOT jobs in raster mode', () => {
  const branch = {
    name: 'चाय की दुकान',
    address: '12 MG Road',
    phone: '9000000000',
    gstNumber: null,
    taxRegime: 'INDIA_GST' as const,
    taxMode: 'INCLUSIVE' as const,
    taxLabel: null,
    taxId: null,
  };
  const order = {
    orderNumber: 'R1',
    type: 'DINE_IN',
    createdAt: new Date('2026-10-18T10:00:00Z'),
    table: { label: '1' },
    customer: { name: 'अमित', phone: null },
    subtotal: 100,
    discountAmount: 0,
    taxAmount: 5,
    tipAmount: 0,
    loyaltyPointsRedeemed: 0,
    loyaltyDiscountAmount: 0,
    totalAmount: 100,
    items: [
      {
        nameSnapshot: 'मसाला चाय',
        quantity: 2,
        unitPriceSnapshot: 50,
        lineTotal: 100,
        taxRateSnapshot: 5,
        modifiers: [{ nameSnapshot: 'अदरक', priceAdjSnapshot: 0 }],
      },
    ],
    payments: [{ method: 'CASH', amount: 100 }],
  };

  it('prints a non-Latin receipt as bitmap with empty unsupportedChars', () => {
    const job = buildReceiptEscPosJob({
      restaurantName: 'नमस्ते रेस्टोरेंट',
      branch,
      currency: 'INR',
      order,
      profile: resolveProfile({ paperWidthMm: 80, raster: true }),
    });
    expect(job.unsupportedChars).toEqual([]);
    const { commands, images, text } = parseRasterJob(job.buffer);
    expect(commands.some((c) => c.startsWith('1d7630'))).toBe(true);
    expect(images[0].widthDots).toBe(576);
    expect(images.reduce((n, img) => n + darkDots(img), 0)).toBeGreaterThan(
      200,
    );
    expect(text).not.toContain('?');
  });

  it('prints a non-Latin KOT as bitmap with empty unsupportedChars', () => {
    const job = buildKotEscPosJob({
      branchName: 'चाय की दुकान',
      profile: resolveProfile({ paperWidthMm: 58, raster: true }),
      order: {
        orderNumber: 'K1',
        type: 'DINE_IN',
        createdAt: new Date('2026-10-18T10:00:00Z'),
        table: { label: '1' },
        customer: { name: 'أحمد' },
        notes: 'بدون بصل',
        items: [
          {
            nameSnapshot: 'شاي',
            quantity: 1,
            kitchenNote: 'حار',
            modifiers: [{ nameSnapshot: 'سكر' }],
          },
        ],
      },
    });
    expect(job.unsupportedChars).toEqual([]);
    const { commands, images, text } = parseRasterJob(job.buffer);
    expect(commands.some((c) => c.startsWith('1d7630'))).toBe(true);
    expect(images[0].widthDots).toBe(384);
    expect(images.reduce((n, img) => n + darkDots(img), 0)).toBeGreaterThan(
      200,
    );
    expect(text).not.toContain('?');
  });

  it('leaves the default native text path unchanged', () => {
    const job = buildReceiptEscPosJob({
      restaurantName: 'Casa Ñandú',
      branch,
      currency: 'EUR',
      order,
      profile: resolveProfile({ paperWidthMm: 80 }),
    });
    expect(job.buffer.includes(Buffer.from([0x1d, 0x76, 0x30]))).toBe(false);
    expect(job.unsupportedChars.length).toBeGreaterThan(0);
  });
});
