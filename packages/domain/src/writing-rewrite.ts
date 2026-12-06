export const REWRITE_INSTRUCTION_LIMIT = 1_000;
export const REWRITE_TEXT_LIMIT = 12_000;
export const NOTE_REWRITE_LIMITS = { characters: 100_000, segments: 2_000, segment: 6_000, context: 1_500 } as const;
export const NOTE_REWRITE_SEGMENT_PATTERN = "^R[1-9][0-9]{0,3}$";
export type NoteRewriteSegment = { id: string; text: string; editable: boolean };
export type NoteRewriteInput = {
  requestId: string;
  action: "REWRITE_NOTE";
  scope: "SELECTION" | "PAGE";
  instruction: string;
  title?: string;
  context?: string;
  segments: NoteRewriteSegment[];
};
export type NoteRewriteChange = { id: string; text: string };

export function noteWritingTitle(title?: string): string | undefined {
  const value = title?.trim().slice(0, 200);
  return value && !/^untitled(?: (?:private )?note)?$/iu.test(value) ? value : undefined;
}

export function noteRewriteWithinBudget(segments: readonly NoteRewriteSegment[]): boolean {
  return segments.length > 0 && segments.length <= NOTE_REWRITE_LIMITS.segments
    && segments.some(segment => segment.editable && Boolean(segment.text.trim()))
    && segments.reduce((length, segment) => length + segment.text.length, 0) <= NOTE_REWRITE_LIMITS.characters
    && new Set(segments.map(segment => segment.id)).size === segments.length;
}

export function parseNoteRewriteResult(value: unknown, request: NoteRewriteInput): NoteRewriteChange[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = value as Record<string, unknown>;
  if (Object.keys(result).length !== 4 || result.contractVersion !== 1 || result.action !== request.action
    || result.requestId !== request.requestId || !Array.isArray(result.changes)
    || result.changes.length > request.segments.length) return null;
  const source = new Map(request.segments.filter(segment => segment.editable).map(segment => [segment.id, segment.text]));
  let length = 0;
  const changes: NoteRewriteChange[] = [];
  for (const change of result.changes) {
    if (!change || typeof change !== "object" || Object.keys(change).length !== 2 || typeof change.id !== "string"
      || typeof change.text !== "string" || !change.text.trim() || source.get(change.id) === change.text
      || !source.delete(change.id) || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(change.text)) return null;
    length += change.text.length;
    if (length > NOTE_REWRITE_LIMITS.characters) return null;
    changes.push({ id: change.id, text: change.text });
  }
  return changes;
}

export function isInlineRewriteText(value: string): boolean {
  return value.length <= REWRITE_TEXT_LIMIT && Boolean(value.trim())
    && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}
