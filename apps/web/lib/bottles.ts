// Bottle maths in whole thousandths of the stock unit, so 0.1 + 0.2 style drift never shows as a lost bottle.
const milli = (value: string | number) => Math.round(Number(value) * 1000);

/** Full bottles and what is left in the open one. Null when the item is not bottled or stock is negative. */
export function splitBottles(quantity: string | number, bottleSize: string | number | null | undefined) {
  if (bottleSize == null) return null;
  const size = milli(bottleSize);
  const total = milli(quantity);
  if (!(size > 0) || total < 0) return null;
  const rest = total % size;
  return { bottles: (total - rest) / size, rest: rest / 1000 };
}
