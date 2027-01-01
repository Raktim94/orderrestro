// Opt-in raster (image) output for thermal printers whose built-in code pages
// cannot represent non-Latin scripts (Devanagari, Bengali, Arabic, Chinese,
// Japanese, Thai, Greek, Cyrillic, ...). Text is drawn by libvips/Pango with a
// system Unicode font into a 1-bit monochrome bitmap and sent with the
// standard ESC/POS "GS v 0" raster bit image command.
//
// Pango handles complex script shaping and bidirectional (RTL) layout; lines
// detected as right-to-left are right-aligned on the paper. `GS v 0` is a
// bitmap command so no printer code page is involved and no character becomes
// '?'. A maximum of 255 rows fits in one command, so tall receipts are sent
// as several consecutive GS v 0 blocks.
//
// sharp's Node API is asynchronous, while EscposWriter.finish() is synchronous.
// Rendering therefore happens in a short-lived child process that runs sharp
// and hands back raw greyscale pixels; all bitmap packing and ESC/POS framing
// stays in this (pure, side-effect-free apart from the render call) module.

import { execFileSync } from 'child_process';
import { existsSync } from 'fs';
import type { Align, PaperWidthMm, PrinterProfile, TextSize } from './encoder';

const GS = 0x1d;
const MAX_ROWS_PER_COMMAND = 255;
const GRAYSCALE_THRESHOLD = 170;
/** Blank rows between rendered lines, at 203 dpi. */
const LINE_GAP_DOTS = 4;

/** Print head width in dots at 203 dpi (58 mm -> 384, 80 mm -> 576). */
export const RASTER_WIDTH_DOTS: Record<PaperWidthMm, number> = {
  58: 384,
  80: 576,
};

/** Fonts with broad Unicode coverage, in discovery order. */
const DEFAULT_FONT_CANDIDATES = [
  process.env.PRINTER_FONT_PATH,
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/freefont/FreeSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  'C:\\Windows\\Fonts\\ARIALUNI.TTF',
  'C:\\Windows\\Fonts\\Nirmala.ttf',
  'C:\\Windows\\Fonts\\arial.ttf',
  '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
  '/Library/Fonts/Arial Unicode.ttf',
].filter((p): p is string => Boolean(p));

export interface UnicodeFont {
  fontfile: string;
  /** Fontconfig family name (optional; fontfile takes precedence). */
  font?: string;
}

let cachedFont: {
  envPath: string | undefined;
  font: UnicodeFont | null;
} | null = null;

/** Discovers a system Unicode font file, honouring PRINTER_FONT_PATH first. */
export function resolveUnicodeFont(): UnicodeFont | null {
  const envPath = process.env.PRINTER_FONT_PATH?.trim() || undefined;
  if (cachedFont && cachedFont.envPath === envPath) return cachedFont.font;
  const candidates = envPath
    ? [envPath, ...DEFAULT_FONT_CANDIDATES.filter((p) => p !== envPath)]
    : DEFAULT_FONT_CANDIDATES;
  let font: UnicodeFont | null = null;
  for (const fontfile of candidates) {
    if (existsSync(fontfile)) {
      const base = fontfile.split(/[\\/]/).pop()?.toLowerCase() ?? '';
      font = {
        fontfile,
        font: base === 'arialuni.ttf' ? 'Arial Unicode MS' : undefined,
      };
      break;
    }
  }
  cachedFont = { envPath, font };
  return font;
}

export interface RasterLine {
  text: string;
  align?: Align;
  bold?: boolean;
  size?: TextSize;
}

export type RasterInputLine = string | RasterLine;

const RTL_SCRIPT =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;

function normalizeLine(line: RasterInputLine): RasterLine {
  return typeof line === 'string' ? { text: line } : line;
}

/**
 * Dots per line for a text size. Mirrors the native encoder's grid: 'wide' and
 * 'big' use half the columns, so they use a proportionally larger font.
 */
function fontSizeDpi(size: TextSize = 'normal'): number {
  switch (size) {
    case 'tall':
      return 300;
    case 'wide':
      return 203;
    case 'big':
      return 300;
    default:
      return 203;
  }
}

interface RenderedLine {
  width: number;
  height: number;
  /** Base64-encoded 8-bit greyscale pixels (0 = black, 255 = white). */
  data: string;
}

// Executed in a child process because sharp renders on libuv's thread pool and
// cannot block for a synchronous result in the caller's event loop.
const RENDER_SCRIPT = `
const sharp = require(process.argv[1]);
const lines = JSON.parse(require('fs').readFileSync(0, 'utf8'));
(async () => {
  const out = [];
  for (const line of lines) {
    const img = sharp({ text: {
      text: line.text,
      font: line.font,
      fontfile: line.fontfile,
      dpi: line.dpi,
      width: line.width,
      wrap: 'char',
      align: 'left',
    } }).greyscale();
    if (line.bold) img.dilate(1);
    const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
    out.push({ width: info.width, height: info.height, data: Buffer.from(data).toString('base64') });
  }
  process.stdout.write(JSON.stringify(out));
})().catch((err) => { process.stderr.write(String(err && err.stack || err)); process.exit(1); });
`;

function renderLinesWithSharp(
  lines: {
    text: string;
    fontfile: string;
    font?: string;
    dpi: number;
    width: number;
    bold: boolean;
  }[],
): RenderedLine[] {
  const sharpPath = require.resolve('sharp');
  const stdout = execFileSync(
    process.execPath,
    ['-e', RENDER_SCRIPT, sharpPath],
    {
      input: JSON.stringify(lines),
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  return JSON.parse(stdout) as RenderedLine[];
}

/** Packs one row of black/white dots MSB-first into widthDots/8 bytes. */
export function packRasterRow(
  pixels: Uint8Array,
  widthDots: number,
  threshold = GRAYSCALE_THRESHOLD,
): Buffer {
  const bytes = widthDots / 8;
  const row = Buffer.alloc(bytes, 0);
  for (let x = 0; x < widthDots; x++) {
    if ((pixels[x] ?? 255) < threshold) {
      row[x >> 3] |= 0x80 >> (x & 7);
    }
  }
  return row;
}

/**
 * Emits one or more `GS v 0 m wL wH xL xH data` commands for packed rows
 * (each row is widthDots/8 bytes, MSB-first, 1 = black dot).
 */
export function rasterBitImageCommands(
  rows: Buffer[],
  widthDots: number,
): Buffer {
  if (rows.length === 0) return Buffer.alloc(0);
  const widthBytes = widthDots / 8;
  if (!Number.isInteger(widthBytes) || widthDots <= 0) {
    throw new Error(`Invalid raster width in dots: ${widthDots}`);
  }
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < rows.length; offset += MAX_ROWS_PER_COMMAND) {
    const slice = rows.slice(offset, offset + MAX_ROWS_PER_COMMAND);
    const section = Buffer.concat(slice);
    if (section.length !== slice.length * widthBytes) {
      throw new Error('Raster row length mismatch');
    }
    chunks.push(
      Buffer.from([
        GS,
        0x76, // v
        0x30, // 0
        0x00, // m = 0 (normal raster bit image)
        widthBytes & 0xff, // wL
        (widthBytes >> 8) & 0xff, // wH
        widthDots & 0xff, // xL
        (widthDots >> 8) & 0xff, // xH
      ]),
      section,
    );
  }
  return Buffer.concat(chunks);
}

/**
 * Renders wrapped text lines as ESC/POS `GS v 0` raster bit images for the
 * paper width in `profile`. Returns an empty Buffer when there is nothing to
 * print. No query is made to the printer's code page: every glyph comes from
 * the Unicode font.
 */
export function rasterTextLines(
  lines: RasterInputLine[],
  profile: PrinterProfile,
): Buffer {
  const widthDots = RASTER_WIDTH_DOTS[profile.paperWidthMm];
  const font = resolveUnicodeFont();
  if (!font) {
    throw new Error(
      'No Unicode font found for raster printing. Set PRINTER_FONT_PATH to a .ttf/.otf file.',
    );
  }

  // Leave a 1-dot margin on each side plus room for bold dilation.
  const textWidth = widthDots - 4;
  const normalized = lines.map(normalizeLine);
  const renderSpecs = normalized
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.text.trim().length > 0)
    .map(({ line, index }) => {
      const size = line.size ?? 'normal';
      return {
        index,
        text: line.text,
        font: font.font,
        fontfile: font.fontfile,
        dpi: fontSizeDpi(size),
        width:
          size === 'wide' || size === 'big'
            ? Math.floor(textWidth / 2)
            : textWidth,
        bold: Boolean(line.bold),
      };
    });

  const rendered =
    renderSpecs.length > 0 ? renderLinesWithSharp(renderSpecs) : [];
  const renderedByIndex = new Map<number, RenderedLine>();
  renderSpecs.forEach((spec, i) =>
    renderedByIndex.set(spec.index, rendered[i]),
  );

  const rows: Buffer[] = [];
  const blankRow = Buffer.alloc(widthDots / 8, 0);

  normalized.forEach((line, index) => {
    const item = renderedByIndex.get(index);
    if (!item) {
      for (let i = 0; i < LINE_GAP_DOTS * 2; i++) rows.push(blankRow);
      return;
    }
    const pixels = Buffer.from(item.data, 'base64');
    const lineRows: Buffer[] = [];
    for (let y = 0; y < item.height; y++) {
      lineRows.push(
        packRasterRow(
          pixels.subarray(y * item.width, (y + 1) * item.width),
          widthDots,
        ),
      );
    }
    const align: Align =
      line.align ?? (RTL_SCRIPT.test(line.text) ? 'right' : 'left');
    const offsetDots =
      align === 'center'
        ? Math.max(0, Math.floor((widthDots - item.width) / 2))
        : align === 'right'
          ? Math.max(0, widthDots - 2 - item.width)
          : 2;
    const shiftBytes = Math.floor(offsetDots / 8);
    const shiftBits = offsetDots & 7;
    // Shift each row into a full-width, white (zero-bit = no ink) canvas.
    for (const row of lineRows) {
      const shifted = Buffer.alloc(widthDots / 8, 0);
      for (let b = 0; b < row.length; b++) {
        if (shiftBits === 0) {
          if (b + shiftBytes < shifted.length) shifted[b + shiftBytes] = row[b];
        } else {
          const hi = row[b] >>> shiftBits;
          const lo = (row[b] << (8 - shiftBits)) & 0xff;
          if (b + shiftBytes < shifted.length) shifted[b + shiftBytes] |= hi;
          if (b + shiftBytes + 1 < shifted.length)
            shifted[b + shiftBytes + 1] |= lo;
        }
      }
      rows.push(shifted);
    }
    for (let i = 0; i < LINE_GAP_DOTS; i++) rows.push(blankRow);
  });

  return rasterBitImageCommands(rows, widthDots);
}
