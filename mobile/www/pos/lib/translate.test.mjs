import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { translateText, tr } from './translate.js';

const words = { Charge: 'Cobrar', Total: 'Total a pagar' };

test('translates a known phrase and keeps surrounding space', () => {
  assert.equal(translateText(words, ' Total '), ' Total a pagar ');
});

test('keeps the amount after a translated word', () => {
  assert.equal(translateText(words, 'Charge ₹480.00'), 'Cobrar ₹480.00');
  assert.equal(translateText(words, 'Charge 120,00 INR'), 'Cobrar 120,00 INR');
});

test('leaves unknown text and names alone', () => {
  assert.equal(translateText(words, 'Chicken 65'), 'Chicken 65');
  assert.equal(translateText(words, 'constructor'), 'constructor');
});

test('tr fills placeholders and falls back to the English key', () => {
  // No language has been started in this process, so active is empty.
  assert.equal(tr('Version {version}', { version: '1.2.3' }), 'Version 1.2.3');
  assert.equal(tr('Recent'), 'Recent');
  assert.equal(
    tr('No server found on this WiFi. {hint}', { hint: 'Try again.' }),
    'No server found on this WiFi. Try again.',
  );
});

/** String literals in a toast argument that are not inside tr() or setupText(). */
function unwrappedLiterals(arg) {
  const out = [];
  for (let i = 0; i < arg.length; ) {
    if (arg.startsWith('tr(', i) || arg.startsWith('setupText(', i)) {
      let depth = 0;
      while (i < arg.length) {
        if (arg[i] === '(') depth++;
        else if (arg[i] === ')') { depth--; if (!depth) { i++; break; } }
        i++;
      }
      continue;
    }
    const quote = arg[i];
    if (quote === "'" || quote === '"' || quote === '`') {
      let j = i + 1;
      let text = '';
      while (j < arg.length && arg[j] !== quote) {
        if (quote === '`' && arg[j] === '$' && arg[j + 1] === '{') {
          let depth = 1;
          j += 2;
          while (j < arg.length && depth) {
            if (arg[j] === '{') depth++;
            else if (arg[j] === '}') depth--;
            j++;
          }
          continue;
        }
        text += arg[j++];
      }
      // Skip short enum/flag literals in conditions ('printed', 'failed', ...);
      // flag anything that looks like an English message instead.
      if (/[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(text) || /[A-Za-z]{10,}/.test(text)) out.push(text.trim());
      i = j + 1;
      continue;
    }
    i++;
  }
  return out;
}

/** The first argument of a toast() call on one line (up to its top-level comma or closing paren). */
function firstToastArg(line) {
  let i = line.indexOf('toast(') + 'toast('.length;
  const start = i;
  let depth = 0;
  for (; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < line.length && line[i] !== quote) {
        if (line[i] === '\\') i++;
        i++;
      }
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) break;
      depth--;
    } else if (ch === ',' && depth === 0) break;
  }
  return line.slice(start, i);
}

test('pos.js toasts go through tr() instead of hardcoded English', () => {
  const src = readFileSync(new URL('../pos.js', import.meta.url), 'utf8');
  const missed = src.split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => /\btoast\(/.test(line) && !/function toast\(/.test(line))
    .flatMap(({ line, n }) => unwrappedLiterals(firstToastArg(line)).map((s) => `${n}: ${s}`));
  assert.deepEqual(missed, [], `Hardcoded toast strings bypass tr():\n${missed.join('\n')}`);
});
