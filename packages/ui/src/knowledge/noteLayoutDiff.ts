import type { ArdenPartialDocumentBlock } from "./ardenDocumentSchema";

type Block = ArdenPartialDocumentBlock;
type DiffRow = { kind: "context" | "added" | "removed"; block: Block; listNumber?: number };

function numberedBlocks(blocks: Block[]) {
  let position = 0;
  return blocks.map(block => {
    if (block.type === "numberedListItem") {
      position = position ? position + 1 : block.props?.start || 1;
      return { block, listNumber: position };
    }
    position = 0;
    return { block };
  });
}

/** Keep the longest common sequence of intact blocks as context.
 * Organize bounds both top-level sequences before this comparison.
 */
export function noteLayoutDiff(before: Block[], after: Block[]): DiffRow[] {
  const oldRows = numberedBlocks(before);
  const newRows = numberedBlocks(after);
  const left = oldRows.map(row => JSON.stringify(row));
  const right = newRows.map(row => JSON.stringify(row));
  const width = right.length + 1;
  const lengths = new Uint16Array((left.length + 1) * width);
  const at = (i: number, j: number) => lengths[i * width + j]!;
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      lengths[i * width + j] = left[i] === right[j] ? 1 + at(i + 1, j) : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }

  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      rows.push({ kind: "context", ...newRows[j++]! });
      i++;
    } else if (i < left.length && (j === right.length || at(i + 1, j) >= at(i, j + 1))) {
      rows.push({ kind: "removed", ...oldRows[i++]! });
    } else {
      rows.push({ kind: "added", ...newRows[j++]! });
    }
  }
  return rows;
}
