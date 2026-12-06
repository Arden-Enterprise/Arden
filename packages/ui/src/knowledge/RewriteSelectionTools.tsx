import { useEffect, useRef, useState } from "react";
import { REWRITE_INSTRUCTION_LIMIT } from "@arden/domain";
import { ApiError } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { runRewrite } from "../shared/writing-action-api";

export function RewriteSelectionTools({ platform, organizationId, text, stale, replacement, onReplacement, onApply, onCancel }: {
  platform: Platform;
  organizationId: string;
  text: string;
  stale: boolean;
  replacement: string | null;
  onReplacement: (value: string | null) => void;
  onApply: (value: string) => boolean;
  onCancel: () => void;
}) {
  const [instruction, setInstruction] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    return () => controller.current?.abort();
  }, []);
  useEffect(() => { if (stale) controller.current?.abort(); }, [stale]);

  const generate = async () => {
    if (stale || pending || controller.current || !instruction.trim() || instruction.length > REWRITE_INSTRUCTION_LIMIT) return;
    const request = new AbortController();
    controller.current = request;
    setPending(true);
    setMessage(null);
    onReplacement(null);
    try {
      const result = await runRewrite(platform, organizationId, text, instruction.trim(), request.signal);
      if (request.signal.aborted) return;
      if (result.status === "CHANGED") onReplacement(result.text);
      else setMessage({ text: result.text });
    } catch (error) {
      if (!request.signal.aborted) setMessage({ error: true, text: error instanceof ApiError && error.code === "WRITING_AI_DISABLED"
        ? "AI writing is not enabled for this organization."
        : error instanceof ApiError && error.code === "WRITING_BUSY"
          ? "Please wait a moment before trying again."
          : "Couldn’t prepare a rewrite. Try again." });
    } finally {
      if (controller.current === request) {
        controller.current = null;
        if (!request.signal.aborted) setPending(false);
      }
    }
  };

  return <form className="organize-note-bar rewrite-selection-tools" aria-label="Rewrite selection"
    onSubmit={event => { event.preventDefault(); void generate(); }}>
    <label className="rewrite-instruction">
      <span>Rewrite selection</span>
      <textarea ref={input} rows={2} value={instruction}
        placeholder="Make it more concise, change the tone, or translate it…"
        disabled={pending || stale} maxLength={REWRITE_INSTRUCTION_LIMIT}
        onChange={event => {
          setInstruction(event.target.value);
          onReplacement(null);
          setMessage(null);
        }} />
    </label>
    <div className="organize-note-actions">
      <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button>
      {replacement && !stale
        ? <button type="button" className="primary-button" onClick={() => {
          if (!onApply(replacement)) setMessage({ error: true, text: "Couldn’t apply this rewrite within the document limits." });
        }}>Apply</button>
        : <button type="submit" className="primary-button" disabled={stale || pending || !instruction.trim()}>Preview rewrite</button>}
    </div>
    {stale ? <p role="status">The document changed. Select the passage again to rewrite it.</p>
      : pending ? <p role="status">Preparing rewrite…</p>
      : message ? <p role={message.error ? "alert" : "status"}>{message.text}</p>
      : replacement && <p className="sr-only" role="status">Rewrite preview ready in the document.</p>}
  </form>;
}
