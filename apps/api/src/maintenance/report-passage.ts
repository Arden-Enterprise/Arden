const unspacedScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const maxSeedHitsPerChunk = 64;
const maxEditDistanceCells = 2_000_000;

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

function collectCandidateWindows(text: string, excerpt: string, maxEdits: number): Array<[number, number]> {
  const chunkSize = Math.floor(excerpt.length / (maxEdits + 1));
  const chunkHits: Array<{ offset: number; positions: number[] }> = [];
  for (let chunkIndex = 0; chunkIndex <= maxEdits; chunkIndex++) {
    const offset = chunkIndex * chunkSize;
    const chunk = excerpt.slice(offset, offset + chunkSize);
    const positions: number[] = [];
    let from = 0;
    while (positions.length < maxSeedHitsPerChunk) {
      const hit = text.indexOf(chunk, from);
      if (hit < 0) break;
      positions.push(hit);
      from = hit + 1;
    }
    if (positions.length > 0) chunkHits.push({ offset, positions });
  }
  // Order windows from rarest seed chunks first so common boilerplate phrases cannot exhaust the cell budget.
  chunkHits.sort((left, right) => left.positions.length - right.positions.length);
  const windows: Array<[number, number]> = [];
  for (const { offset, positions } of chunkHits) {
    for (const hit of positions) {
      const start = Math.max(0, hit - offset - maxEdits);
      const end = Math.min(text.length, hit - offset + excerpt.length + maxEdits);
      if (windows.some(([seenStart, seenEnd]) => start >= seenStart && end <= seenEnd)) continue;
      windows.push([start, end]);
    }
  }
  return windows;
}

/** Match a contiguous excerpt, allowing minor typing differences in longer passages. */
export function matchesReportPassage(source: string, passage: string): boolean {
  const text = normalize(source);
  const excerpt = normalize(passage);
  if (!excerpt) return false;
  if (hasExactBoundedMatch(text, excerpt)) return true;

  const maxEdits = Math.min(12, Math.floor(excerpt.length / 8));
  if (!maxEdits || excerpt.length > 500 || text.length > 200_000 || text.length < excerpt.length - maxEdits) return false;

  const windows = collectCandidateWindows(text, excerpt, maxEdits);
  if (windows.length === 0) return false;

  const first = excerpt[0]!;
  const last = excerpt[excerpt.length - 1]!;
  const length = excerpt.length;
  const previous = new Uint16Array(length + 1);
  const current = new Uint16Array(length + 1);
  let remainingCells = maxEditDistanceCells;

  for (const [start, end] of windows) {
    const windowLength = end - start;
    if (windowLength * length > remainingCells) {
      const allowed = Math.floor(remainingCells / length);
      if (allowed < length - maxEdits) break;
      remainingCells = 0;
      if (matchesWindow(text, start, start + allowed, excerpt, first, last, maxEdits, previous, current)) return true;
      break;
    }
    remainingCells -= windowLength * length;
    if (matchesWindow(text, start, end, excerpt, first, last, maxEdits, previous, current)) return true;
  }
  return false;
}

function matchesWindow(
  text: string, start: number, end: number, excerpt: string, first: string, last: string, maxEdits: number,
  previous: Uint16Array, current: Uint16Array,
): boolean {
  const length = excerpt.length;
  if (isStartBoundary(text, start, first)) {
    for (let i = 0; i <= length; i++) previous[i] = i;
  } else {
    previous.fill(maxEdits + 1);
  }
  for (let position = start; position < end; position++) {
    current[0] = isStartBoundary(text, position + 1, first) ? 0 : maxEdits + 1;
    const ch = text[position]!;
    for (let i = 1; i <= length; i++) {
      const substitution = ch === excerpt[i - 1] ? 0 : 1;
      current[i] = Math.min(previous[i]! + 1, current[i - 1]! + 1, previous[i - 1]! + substitution);
    }
    if (current[length]! <= maxEdits && isEndBoundary(text, position + 1, last)) return true;
    const swap = previous;
    previous = current;
    current = swap;
  }
  return false;
}
