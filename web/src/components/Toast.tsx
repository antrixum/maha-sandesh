import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/** One message at a time, at the bottom of the page. */
export function useToast(ms: number): { toast: (text: string) => void; toastNode: ReactNode } {
  const [text, setText] = useState("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const toast = useCallback((next: string) => {
    setText(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setText(""), ms);
  }, [ms]);
  return { toast, toastNode: <div className="toast" role="status" aria-live="polite" hidden={!text}>{text}</div> };
}
