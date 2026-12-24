// Adding many tables in one go: "T" starting at 1, 10 tables -> T1 ... T10.

export const MAX_TABLES_AT_ONCE = 100;

/** The table names a bulk add would create, or throws a plain-language error. Nothing is created here. */
export function planTables({ existing = [], prefix = 'T', from = 1, count = 1 } = {}) {
  prefix = String(prefix ?? '').trim().slice(0, 12);
  from = Number(from);
  count = Number(count);
  if (!Number.isInteger(from) || from < 0 || from > 9999) throw new Error('Start number must be a whole number, for example 1.');
  if (!Number.isInteger(count) || count < 1 || count > MAX_TABLES_AT_ONCE) throw new Error(`How many must be a whole number from 1 to ${MAX_TABLES_AT_ONCE}.`);
  const taken = new Set(existing.map((l) => String(l).trim().toLowerCase()));
  const labels = Array.from({ length: count }, (_, i) => `${prefix}${from + i}`);
  const clash = labels.find((l) => taken.has(l.toLowerCase()));
  if (clash) throw new Error(`A table named ${clash} already exists. Change the start number or the name.`);
  return labels;
}

export const TABLE_SHAPES = [['square', 'Square'], ['round', 'Round'], ['rect', 'Rectangle'], ['booth', 'Booth (sofa)'], ['counter', 'Bar seat']];
export const tableShape = (s) => (TABLE_SHAPES.some(([v]) => v === s) ? s : 'square');

/** A small top view of a table: chairs, sofa benches or a bar with stools. Decorative; the tile carries the text. */
export function tableIcon(shape) {
  const chair = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="currentColor" opacity=".55"/>`;
  const top = (x, y, w, h, rx) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="2"/>`;
  const four = (l, r) => chair(20, 0, 8, 4) + chair(20, 28, 8, 4) + chair(l, 12, 4, 8) + chair(r, 12, 4, 8);
  const body = {
    square: () => four(9, 35) + top(14, 6, 20, 20, 4),
    round: () => four(9, 35) + top(14, 6, 20, 20, 10),
    rect: () => chair(10, 2, 8, 4) + chair(30, 2, 8, 4) + chair(10, 26, 8, 4) + chair(30, 26, 8, 4) + top(5, 8, 38, 16, 3),
    booth: () => chair(3, 0, 42, 7) + chair(3, 25, 42, 7) + top(8, 10, 32, 12, 3),
    counter: () => top(3, 5, 42, 11, 2) + [10, 24, 38].map((x) => `<circle cx="${x}" cy="25" r="5" fill="currentColor" opacity=".55"/>`).join(''),
  }[tableShape(shape)]();
  return `<svg class="tbl-ic" viewBox="0 0 48 32" aria-hidden="true">${body}</svg>`;
}
