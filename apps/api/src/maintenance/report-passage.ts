function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\u00ad/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

/** Match a contiguous excerpt, allowing minor typing differences in longer passages. */
export function matchesReportPassage(source: string, passage: string): boolean {
  const text = normalize(source);
  const excerpt = normalize(passage);
  if (!excerpt) return false;
  if (` ${text} `.includes(` ${excerpt} `)) return true;

  const maxEdits = Math.min(12, Math.floor(excerpt.length / 8));
  if (!maxEdits || excerpt.length > 500 || text.length > 200_000 || text.length < excerpt.length - maxEdits) return false;

  // With at most k edits, at least one of k+1 disjoint chunks must still occur verbatim.
  const chunkSize = Math.floor(excerpt.length / (maxEdits + 1));
  const hasSeed = Array.from({ length: maxEdits + 1 }, (_, index) => excerpt.slice(index * chunkSize, (index + 1) * chunkSize))
    .some(chunk => text.includes(chunk));
  if (!hasSeed) return false;

  // Substring edit distance. Candidate excerpts start and end at word boundaries.
  let previous = Uint16Array.from({ length: excerpt.length + 1 }, (_, index) => index);
  let current = new Uint16Array(previous.length);
  for (let position = 0; position < text.length; position++) {
    current[0] = text[position] === " " ? 0 : maxEdits + 1;
    for (let length = 1; length <= excerpt.length; length++) {
      const substitution = text[position] === excerpt[length - 1] ? 0 : 1;
      current[length] = Math.min(previous[length]! + 1, current[length - 1]! + 1, previous[length - 1]! + substitution);
    }
    if ((position + 1 === text.length || text[position + 1] === " ") && current[excerpt.length]! <= maxEdits) return true;
    [previous, current] = [current, previous];
  }
  return false;
}
