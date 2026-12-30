import { createHash } from 'node:crypto';
import type {
  AllergenSourceDto,
  AllergenSummary,
  AllergenState,
} from '@nodedr-restaurant/types';

export interface EvidenceRevision {
  id: string;
  parentIds: string[];
  sourceScope: string;
  sources: AllergenSourceDto[];
}
export interface EvidenceReview {
  id: string;
  parentIds: string[];
  revisionId: string;
  fingerprint: string;
  coverageConfirmed: boolean;
  reviewedAt: string;
  nextReviewAt: string | null;
}
export interface AllergenNode {
  key: string;
  name: string;
  active: boolean;
  identity: unknown;
  dependencies: { key: string; kind: string; quantity?: string }[];
  legacy: string[];
  revisions: EvidenceRevision[];
  reviews: EvidenceReview[];
  observedSupplierIds: string[];
  unknownProvenance: boolean;
  alternatives?: boolean;
  sourceProblems?: string[];
  historicalWarnings?: string[];
}
export interface AllergenGraph {
  enabled: boolean;
  catalogVersion: string;
  catalog: { code: string; name: string }[];
  nodes: Record<string, AllergenNode>;
  conflict?: boolean;
}
export interface AllergenResolution {
  summary: AllergenSummary;
  fingerprint: string;
  heads: string[];
  reasons: string[];
  review: EvidenceReview | null;
  reviewHeads: string[];
}

// Object key order and database row order must not invalidate a review.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export function allergenFingerprint(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}
export function revisionHeads<T extends { id: string; parentIds: string[] }>(
  revisions: T[],
): T[] {
  const parents = new Set(revisions.flatMap((r) => r.parentIds));
  return revisions
    .filter((r) => !parents.has(r.id))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Every key whose composition leads into a loop, found in one pass. */
function keysThatReachACycle(nodes: AllergenGraph['nodes']): Set<string> {
  // Remove the keys that have no unresolved component until none are left to
  // remove. Whatever remains is in a loop or depends on one.
  const waiting = new Map<string, number>();
  const usedBy = new Map<string, string[]>();
  for (const [key, node] of Object.entries(nodes)) {
    const children = node.dependencies.filter((d) => nodes[d.key]);
    waiting.set(key, children.length);
    for (const d of children)
      usedBy.set(d.key, [...(usedBy.get(d.key) ?? []), key]);
  }
  const ready = [...waiting].filter(([, n]) => n === 0).map(([key]) => key);
  for (const key of ready)
    for (const parent of usedBy.get(key) ?? []) {
      const left = waiting.get(parent)! - 1;
      waiting.set(parent, left);
      if (left === 0) ready.push(parent);
    }
  const done = new Set(ready);
  return new Set(Object.keys(nodes).filter((key) => !done.has(key)));
}

/** One request-local resolver; no queries during recursive traversal. */
export function createAllergenResolver(graph: AllergenGraph, now = new Date()) {
  const memo = new Map<string, AllergenResolution>();
  const fallback = (key: string, reason: string): AllergenResolution => ({
    summary: {
      enabled: graph.enabled,
      complete: false,
      results: graph.catalog.map((a) => ({ ...a, state: 'UNKNOWN' })),
      legacyWarnings: [],
      capturedAt: now.toISOString(),
      includesAlternatives: false,
    },
    fingerprint: allergenFingerprint({ key, reason }),
    heads: [],
    reasons: [`${key}: ${reason}`],
    review: null,
    reviewHeads: [],
  });
  const looping = keysThatReachACycle(graph.nodes);
  // A recipe that leads back to itself can never be complete. Walking it path by
  // path takes exponential time, so read every reachable component once and keep
  // the warnings they declare.
  function cyclic(key: string): AllergenResolution {
    const present = new Set<string>();
    const mayContain = new Set<string>();
    const legacy = new Set<string>();
    const seen = new Set([key]);
    const queue = [key];
    for (const next of queue) {
      const node = graph.nodes[next];
      if (!node) continue;
      for (const warning of node.legacy) legacy.add(warning);
      for (const source of node.revisions.flatMap((r) => r.sources))
        for (const [code, state] of Object.entries(source.results)) {
          if (state === 'PRESENT') present.add(code);
          if (state === 'MAY_CONTAIN') mayContain.add(code);
        }
      for (const d of node.dependencies)
        if (!seen.has(d.key)) {
          seen.add(d.key);
          queue.push(d.key);
        }
    }
    const lower = new Set([...legacy].map((v) => v.toLowerCase()));
    const base = fallback(key, 'Composition cycle');
    const node = graph.nodes[key];
    return {
      ...base,
      summary: {
        ...base.summary,
        legacyWarnings: [...legacy].sort(),
        results: graph.catalog.map((a) => ({
          ...a,
          state:
            present.has(a.code) ||
            lower.has(a.code.toLowerCase()) ||
            lower.has(a.name.toLowerCase())
              ? 'PRESENT'
              : mayContain.has(a.code)
                ? 'MAY_CONTAIN'
                : 'UNKNOWN',
        })),
      },
      // Keep this record's own heads, so a new declaration still replaces them.
      heads: revisionHeads(node.revisions).map((r) => r.id),
    };
  }
  function visit(key: string, path: Set<string>): AllergenResolution {
    if (path.size >= 100)
      return fallback(key, 'Composition is too deep to review');
    if (memo.has(key)) return memo.get(key)!;
    const node = graph.nodes[key];
    if (!node) return fallback(key, 'Missing composition record');
    if (looping.has(key)) {
      const result = cyclic(key);
      memo.set(key, result);
      return result;
    }
    const nextPath = new Set([...path, key]);
    const dependencies = [...node.dependencies].sort((a, b) =>
      canonical(a).localeCompare(canonical(b)),
    );
    const children = dependencies.map((d) => visit(d.key, nextPath));
    const heads = revisionHeads(node.revisions);
    const fingerprint = allergenFingerprint({
      catalog: graph.catalog,
      catalogVersion: graph.catalogVersion,
      identity: node.identity,
      active: node.active,
      legacy: [...node.legacy].sort(),
      revisions: heads,
      observedSupplierIds: [...node.observedSupplierIds].sort(),
      unknownProvenance: node.unknownProvenance,
      dependencies: dependencies.map((d, i) => ({
        ...d,
        fingerprint: children[i].fingerprint,
        reviewHeads: children[i].reviewHeads,
      })),
    });
    const head = heads.length === 1 ? heads[0] : undefined;
    const currentReviews = revisionHeads(
      node.reviews.filter((r) => r.revisionId === head?.id),
    );
    const review =
      currentReviews.length === 1 &&
      currentReviews[0].fingerprint === fingerprint &&
      currentReviews[0].coverageConfirmed
        ? currentReviews[0]
        : null;
    const expired = (date?: string | null) =>
      !!date &&
      (!Number.isFinite(Date.parse(date)) || Date.parse(date) <= now.getTime());
    const reasons: string[] = [];
    const add = (reason: string) => reasons.push(`${node.name}: ${reason}`);
    if (!graph.enabled) add('Allergen declarations are disabled');
    if (!graph.catalog.length) add('No allergen list configured');
    if (graph.conflict) add('Unresolved configuration sync conflict');
    for (const problem of node.sourceProblems ?? []) add(problem);
    if (!node.active) add('Inactive composition record');
    if (heads.length !== 1)
      add(
        heads.length ? 'Conflicting declaration revisions' : 'No declaration',
      );
    if (currentReviews.length > 1) add('Conflicting reviews');
    if (!review) add('Declaration or composition needs review');
    if (review && expired(review.nextReviewAt)) add('Review deadline passed');
    if (heads.some((r) => !r.sources.length || !r.sourceScope.trim()))
      add('Missing source coverage');
    if (heads.some((r) => r.sources.some((s) => expired(s.validUntil))))
      add('Source validity deadline passed');
    if (dependencies.some((d) => d.quantity != null && Number(d.quantity) < 0))
      add('Ingredient removal requires staff verification');
    const sources = heads.flatMap((r) => r.sources);
    if (
      node.observedSupplierIds.some(
        (id) => !sources.some((s) => s.supplierId === id),
      )
    )
      add('Stock from an undeclared supplier');
    // A confirmed whole-product scope is required even when stock provenance is unavailable.
    if (node.unknownProvenance && (!review || !head?.sourceScope.trim()))
      add('Stock provenance requires explicit source coverage');
    reasons.push(...children.flatMap((c) => c.reasons));
    const legacyWarnings = [
      ...new Set([
        ...node.legacy,
        ...children.flatMap((c) => c.summary.legacyWarnings),
      ]),
    ].sort();
    if (
      node.legacy.some(
        (value) =>
          !graph.catalog.some(
            (a) =>
              a.code.toLowerCase() === value.toLowerCase() ||
              a.name.toLowerCase() === value.toLowerCase(),
          ),
      )
    )
      add('Unmapped legacy allergen warning');
    if (
      graph.catalog.some(
        (a) =>
          sources.length > 0 &&
          sources.every((s) => s.results[a.code] === 'DECLARED_ABSENT') &&
          children.some((c) =>
            c.summary.results.some(
              (r) =>
                r.code === a.code &&
                (r.state === 'PRESENT' || r.state === 'MAY_CONTAIN'),
            ),
          ),
      )
    ) {
      add('Whole-product declaration contradicts a component warning');
    }
    if (
      sources.some((s) =>
        graph.catalog.some(
          (a) => !s.results[a.code] || s.results[a.code] === 'UNKNOWN',
        ),
      )
    )
      add('Source declaration has unknown results');
    const completeBeforeResults =
      reasons.length === 0 && children.every((c) => c.summary.complete);
    // A coverage acknowledgement alone must not erase known warnings. Historical
    // positives remain visible until the replacement and all its inputs are complete.
    const warningSources = completeBeforeResults
      ? sources
      : node.revisions.flatMap((r) => r.sources);
    const results = graph.catalog.map((a) => {
      const current = sources.map((s) => s.results[a.code] ?? 'UNKNOWN');
      const warnings = warningSources.map((s) => s.results[a.code]);
      const childStates = children.map(
        (c) =>
          c.summary.results.find((r) => r.code === a.code)?.state ?? 'UNKNOWN',
      );
      const legacyPresent = node.legacy.some((v) =>
        [a.code.toLowerCase(), a.name.toLowerCase()].includes(v.toLowerCase()),
      );
      const all = [...warnings, ...childStates];
      const state: AllergenState =
        legacyPresent || all.includes('PRESENT')
          ? 'PRESENT'
          : all.includes('MAY_CONTAIN')
            ? 'MAY_CONTAIN'
            : completeBeforeResults &&
                current.length > 0 &&
                current.every((s) => s === 'DECLARED_ABSENT') &&
                childStates.every((s) => s === 'DECLARED_ABSENT')
              ? 'DECLARED_ABSENT'
              : 'UNKNOWN';
      return { ...a, state };
    });
    const result: AllergenResolution = {
      summary: {
        enabled: graph.enabled,
        complete:
          reasons.length === 0 &&
          results.length > 0 &&
          results.every((r) => r.state !== 'UNKNOWN'),
        results,
        legacyWarnings: [
          ...new Set([
            ...legacyWarnings,
            ...(!completeBeforeResults ? (node.historicalWarnings ?? []) : []),
          ]),
        ].sort(),
        capturedAt: now.toISOString(),
        validUntil:
          [
            review?.nextReviewAt,
            ...sources.map((s) => s.validUntil),
            ...children.map((c) => c.summary.validUntil),
          ]
            .filter((s): s is string => !!s)
            .sort()[0] ?? null,
        includesAlternatives:
          !!node.alternatives ||
          sources.length > 1 ||
          children.some((c) => c.summary.includesAlternatives),
      },
      fingerprint,
      heads: heads.map((r) => r.id),
      reasons: [...new Set(reasons)],
      review,
      reviewHeads: currentReviews.map((r) => r.id),
    };
    memo.set(key, result);
    return result;
  }
  return (key: string) => visit(key, new Set());
}
export function resolveAllergens(
  graph: AllergenGraph,
  key: string,
  now = new Date(),
) {
  return createAllergenResolver(graph, now)(key);
}
