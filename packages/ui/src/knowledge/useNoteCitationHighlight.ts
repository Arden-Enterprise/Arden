import { useEffect, useState, type RefObject } from "react";
import { apiRequest } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { clearHighlight, noteAnchorRanges, paintHighlight, quoteRanges } from "./citationHighlight";
import type { KnowledgeCitationReference, NoteCitationAnchor } from "./knowledgeCitation";

const highlightName = "arden-citation";

export function useNoteCitationHighlight(reader: RefObject<HTMLElement | null>, citation: KnowledgeCitationReference | null,
  platform: Platform | undefined, organizationId: string | undefined): boolean {
  const [unhighlighted, setUnhighlighted] = useState<KnowledgeCitationReference | null>(null);
  useEffect(() => {
    const root = reader.current?.querySelector<HTMLElement>(".knowledge-reader-content");
    if (!root || !citation) return;
    const visibleCitation = citation;
    const hasExcerpt = Boolean(visibleCitation.excerpt.trim());
    const abort = new AbortController();
    let observer: MutationObserver | undefined;
    let timeout: number | undefined;
    let outlined: HTMLElement | undefined;
    setUnhighlighted(null);

    const findBlock = (blockId: string) => Array.from(root.querySelectorAll<HTMLElement>("[data-id], [data-source-block-id]"))
      .find(element => element.dataset.id === blockId || element.dataset.sourceBlockId === blockId);
    const fail = () => { if (hasExcerpt) setUnhighlighted(visibleCitation); };
    const reveal = (block: HTMLElement, ranges: Range[]) => {
      const painted = paintHighlight(highlightName, ranges);
      if (!painted) {
        outlined = block;
        block.classList.add("is-citation-source");
        fail();
      }
      const destination = ranges[0]?.startContainer.parentElement ?? block;
      destination.scrollIntoView?.({ block: "center",
        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    };
    const waitForContent = (tryReveal: () => boolean) => {
      if (tryReveal()) return;
      observer = new MutationObserver(() => {
        if (!tryReveal()) return;
        observer?.disconnect();
        window.clearTimeout(timeout);
      });
      observer.observe(root, { childList: true, subtree: true, characterData: true });
      timeout = window.setTimeout(() => { observer?.disconnect(); fail(); }, 5_000);
    };

    if (platform && organizationId) {
      const { versionId, excerpt, startOffset, endOffset } = visibleCitation;
      if (!hasExcerpt || startOffset === undefined || endOffset === undefined) fail();
      else {
        const path = `/api/v1/organizations/${organizationId}/knowledge/published/${versionId}/citation-anchors`;
        void apiRequest<{ anchors: NoteCitationAnchor[] }>(platform, path, {
          method: "POST", body: JSON.stringify({ excerpt, startOffset, endOffset }), signal: abort.signal,
        }, 10_000).then(({ anchors }) => {
          if (abort.signal.aborted) return;
          if (!anchors.length) { fail(); return; }
          waitForContent(() => {
            const blocks = anchors.map(anchor => findBlock(anchor.blockId));
            if (!blocks[0] || blocks.some(block => !block)) return false;
            const resolved = anchors.map((anchor, index) => noteAnchorRanges(blocks[index]!, anchor));
            if (resolved.some(ranges => !ranges.length)) return false;
            reveal(blocks[0], resolved.flat());
            return true;
          });
        }).catch(() => { if (!abort.signal.aborted) fail(); });
      }
    } else if (visibleCitation.blockId) {
      // Preserve source outlines for callers without a server-backed publication.
      const blockId = visibleCitation.blockId;
      waitForContent(() => {
        const block = findBlock(blockId);
        if (!block) return false;
        reveal(block, quoteRanges(block, visibleCitation.excerpt));
        return true;
      });
    } else fail();

    return () => {
      abort.abort();
      observer?.disconnect();
      window.clearTimeout(timeout);
      clearHighlight(highlightName);
      outlined?.classList.remove("is-citation-source");
    };
  }, [reader, citation, platform, organizationId]);
  return citation !== null && unhighlighted === citation;
}
