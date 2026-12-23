// Guards two mistakes that reached merged code once (#598 and the slices merged
// through #600): a translation lookup wrapped in backticks, and a tr() key that
// was never added to the catalogue (so it silently stays English).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import dictionaries from './translations.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SOURCES = {
  'pos.js': read('../pos.js'),
  'connect.js': read('../../connect.js'),
  'index.html': read('../../index.html'),
};

test('no translation lookup is wrapped in a template literal', () => {
  for (const [name, src] of Object.entries(SOURCES)) {
    assert.doesNotMatch(
      src,
      /`\s*tr\(/,
      `${name}: tr() inside backticks would show the source text to the user`,
    );
  }
});

test('every tr() key has a Spanish translation', () => {
  const es = dictionaries.es || {};
  const missing = [];
  for (const [name, src] of Object.entries(SOURCES)) {
    for (const m of src.matchAll(
      /\btr\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g,
    )) {
      const key = m[1] ?? m[2];
      if (!(key in es)) missing.push(`${name}: ${key}`);
    }
  }
  assert.deepEqual(missing, []);
});
