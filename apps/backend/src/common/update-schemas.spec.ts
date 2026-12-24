import * as types from '@nodedr-restaurant/types';
import type { z } from 'zod';

// A PATCH body must contain only what the caller sent. In zod 4 `.partial()` keeps `.default()`, which silently
// reset stored values (table position, delivery fee, ...).
describe('update schemas', () => {
  const updates = Object.entries(types).filter(([name]) =>
    /(Update|Patch)\w*Schema$/.test(name),
  ) as [string, z.ZodType][];

  it('finds them', () => {
    expect(updates.length).toBeGreaterThan(3);
  });

  it.each(updates)('%s adds no defaults to an empty body', (_name, schema) => {
    const result = schema.safeParse({});
    if (result.success) expect(result.data).toEqual({});
  });
});
