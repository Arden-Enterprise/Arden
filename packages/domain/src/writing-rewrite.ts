export const REWRITE_INSTRUCTION_LIMIT = 1_000;
export const REWRITE_TEXT_LIMIT = 12_000;

export function isInlineRewriteText(value: string): boolean {
  return value.length <= REWRITE_TEXT_LIMIT && Boolean(value.trim())
    && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}
