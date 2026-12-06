const unspacedScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const maxEditDistanceCells = 2_000_000;

type Budget = { remainingCells: number };

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\u00ad/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

function isStartBoundary(text: string, index: number, excerptFirst: string): boolean {
  if (index <= 0) return true;
  const before = text[index - 1]!;
  return before === " " || unspacedScript.test(excerptFirst) || unspacedScript.test(before);
}

function isEndBoundary(text: string, end: number, excerptLast: string): boolean {
  if (end >= text.length) return true;
  const after = text[end]!;
  return after === " " || unspacedScript.test(excerptLast) || unspacedScript.test(after);
}

function hasExactBoundedMatch(text: string, excerpt: string): boolean {
  const first = excerpt[0]!;
  const last = excerpt[excerpt.length - 1]!;
  let from = 0;
  while (from <= text.length - excerpt.length) {
    const index = text.indexOf(excerpt, from);
    if (index < 0) return false;
    if (isStartBoundary(text, index, first) && isEndBoundary(text, index + excerpt.length, last)) return true;
    from = index + 1;
  }
  return false;
}

function countChunkHits(text: string, chunk: string): number {
  let count = 0;
  let from = 0;
  while (true) {
    const hit = text.indexOf(chunk, from);
    if (hit < 0) return count;
    count += 1;
    from = hit + 1;
  }
}

/**
 * Seed-aligned banded Levenshtein on one side of an exact chunk match.
 * Evaluates only cells within |textConsumed - patternConsumed| <= maxEdits and exits early when a row cannot fit.
 */
function bandedSideEdits(
  text: string,
  textAnchor: number,
  dir: -1 | 1,
  excerpt: string,
  excerptAnchor: number,
  patternLen: number,
  maxEdits: number,
  checkBoundary: (boundaryIndex: number) => boolean,
  budget: Budget,
  prev: Uint16Array,
  curr: Uint16Array,
): number {
  const inf = maxEdits + 1;
  const maxTextAvailable = dir === -1 ? textAnchor : text.length - textAnchor;
  const maxCols = Math.min(maxTextAvailable, patternLen + maxEdits);

  if (patternLen === 0) {
    const limit = Math.min(maxEdits, maxCols);
    if (budget.remainingCells <= 0) return inf;
    budget.remainingCells = Math.max(0, budget.remainingCells - (limit + 1));
    for (let j = 0; j <= limit; j++) {
      if (checkBoundary(textAnchor + dir * j)) return j;
    }
    return inf;
  }

  const row0End = Math.min(maxEdits, maxCols);
  for (let j = 0; j <= row0End; j++) prev[j] = j;
  if (row0End + 1 <= maxCols) prev[row0End + 1] = inf;

  for (let i = 1; i <= patternLen; i++) {
    const jMin = Math.max(0, i - maxEdits);
    const jMax = Math.min(maxCols, i + maxEdits);
    const cells = jMax - jMin + 1;
    if (cells > budget.remainingCells) {
      budget.remainingCells = 0;
      return inf;
    }
    budget.remainingCells -= cells;

    const pChar = excerpt[dir === -1 ? excerptAnchor - i : excerptAnchor + i - 1]!;
    if (jMin > 0) curr[jMin - 1] = inf;
    let rowMin = inf;
    for (let j = jMin; j <= jMax; j++) {
      const del = j <= i - 1 + maxEdits ? prev[j]! + 1 : inf;
      const ins = j > jMin ? curr[j - 1]! + 1 : inf;
      const sub = j > 0
        ? prev[j - 1]! + (text[dir === -1 ? textAnchor - j : textAnchor + j - 1] === pChar ? 0 : 1)
        : inf;
      let val = del < ins ? del : ins;
      if (sub < val) val = sub;
      if (val > inf) val = inf;
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (jMax + 1 <= maxCols) curr[jMax + 1] = inf;
    if (rowMin > maxEdits) return inf;
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  const finalMin = Math.max(0, patternLen - maxEdits);
  const finalMax = Math.min(maxCols, patternLen + maxEdits);
  let best = inf;
  for (let j = finalMin; j <= finalMax; j++) {
    const cost = prev[j]!;
    if (cost < best && checkBoundary(textAnchor + dir * j)) best = cost;
  }
  return best;
}

/** Match a contiguous excerpt, allowing minor typing differences in longer passages. */
export function matchesReportPassage(source: string, passage: string): boolean {
  const text = normalize(source);
  const excerpt = normalize(passage);
  if (!excerpt) return false;
  if (hasExactBoundedMatch(text, excerpt)) return true;

  const maxEdits = Math.min(12, Math.floor(excerpt.length / 8));
  if (!maxEdits || excerpt.length > 500 || text.length > 200_000 || text.length < excerpt.length - maxEdits) return false;

  const length = excerpt.length;
  const chunkSize = Math.floor(length / (maxEdits + 1));
  const chunks: Array<{ offset: number; chunk: string; count: number }> = [];
  for (let chunkIndex = 0; chunkIndex <= maxEdits; chunkIndex++) {
    const offset = chunkIndex * chunkSize;
    const chunk = excerpt.slice(offset, offset + chunkSize);
    const count = countChunkHits(text, chunk);
    if (count > 0) chunks.push({ offset, chunk, count });
  }
  if (chunks.length === 0) return false;

  // Check rarest seed chunks first so common boilerplate cannot consume the shared cell budget first.
  chunks.sort((left, right) => left.count - right.count);

  const first = excerpt[0]!;
  const last = excerpt[length - 1]!;
  const prev = new Uint16Array(length + maxEdits + 2);
  const curr = new Uint16Array(length + maxEdits + 2);
  const budget: Budget = { remainingCells: maxEditDistanceCells };
  const checkStart = (index: number) => isStartBoundary(text, index, first);
  const checkEnd = (index: number) => isEndBoundary(text, index, last);

  for (const { offset, chunk } of chunks) {
    const rightOffset = offset + chunkSize;
    const rightLen = length - rightOffset;
    let from = 0;
    while (budget.remainingCells > 0) {
      const hit = text.indexOf(chunk, from);
      if (hit < 0) break;
      from = hit + 1;
      const leftEdits = bandedSideEdits(
        text, hit, -1, excerpt, offset, offset, maxEdits, checkStart, budget, prev, curr,
      );
      if (leftEdits > maxEdits) continue;
      const rightBudget = maxEdits - leftEdits;
      const rightEdits = bandedSideEdits(
        text, hit + chunkSize, 1, excerpt, rightOffset, rightLen, rightBudget, checkEnd, budget, prev, curr,
      );
      if (rightEdits <= rightBudget) return true;
    }
    if (budget.remainingCells <= 0) break;
  }
  return false;
}
