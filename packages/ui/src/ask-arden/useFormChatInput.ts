import { useCallback, useRef, useState } from "react";

export type FormChatInputResult = { kind: "question" }
  | { kind: "handled"; notice: string; clearDraft: boolean; offerQuestion?: boolean };
type Receiver = { conversationId: string; title: string; focus: () => void; input: (text: string) => FormChatInputResult };

export type FormChatInputBridge = ReturnType<typeof useFormChatInput>;

export function useFormChatInput(conversationId: string | null) {
  const receiver = useRef<Receiver | null>(null);
  const [active, setActive] = useState<Receiver | null>(null);
  const [result, setResult] = useState<Extract<FormChatInputResult, { kind: "handled" }> | null>(null);
  const [draft, setDraft] = useState("");

  const attach = useCallback((next: Receiver) => {
    receiver.current = next;
    setActive(next);
    setResult(null);
    setDraft("");
    return () => {
      if (receiver.current !== next) return;
      receiver.current = null;
      setActive(null);
      setResult(null);
      setDraft("");
    };
  }, []);

  const activeResult = active?.conversationId === conversationId ? result : null;
  return {
    attach,
    title: active?.conversationId === conversationId ? active.title : null,
    draft,
    setDraft: (value: string) => { setDraft(value); setResult(null); },
    clearDraft: () => setDraft(""),
    notice: activeResult?.notice,
    offerQuestion: activeResult?.offerQuestion === true,
    focusForm: () => { if (receiver.current?.conversationId === conversationId) receiver.current.focus(); },
    submit(text: string) {
      const current = receiver.current;
      if (!current || current.conversationId !== conversationId) return { kind: "question" } as const;
      const result = current.input(text);
      setResult(result.kind === "handled" ? result : null);
      return result;
    },
  };
}
