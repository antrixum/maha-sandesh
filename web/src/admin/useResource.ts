import { useCallback, useMemo, useRef, useState } from "react";
import { errorText } from "../lib/api";
import { SessionExpired } from "./session";

interface State<T> { data: T | null; at: number | null; error: string | null; loading: boolean }

export interface Resource<T> extends State<T> {
  /** Loads again. The old data is hidden meanwhile unless `keep` is set. The newest call wins. */
  load: (fetcher: () => Promise<T>, keep?: boolean) => Promise<void>;
  /** Loads only if there is no data and nothing is loading. */
  ensure: (fetcher: () => Promise<T>) => void;
  patch: (change: (data: T) => T) => void;
}

/** Data shared by the console's pages, kept while moving between them. */
export function useResource<T>(): Resource<T> {
  const [state, setState] = useState<State<T>>({ data: null, at: null, error: null, loading: false });
  const call = useRef(0);
  const settled = useRef<"empty" | "loading" | "loaded">("empty");

  const load = useCallback(async (fetcher: () => Promise<T>, keep = false) => {
    const id = ++call.current;
    settled.current = "loading";
    setState((s) => ({ data: keep ? s.data : null, at: s.at, error: null, loading: true }));
    try {
      const data = await fetcher();
      if (id !== call.current) return;
      settled.current = "loaded";
      setState({ data, at: Date.now(), error: null, loading: false });
    } catch (err) {
      if (id !== call.current || err instanceof SessionExpired) return;
      settled.current = "empty";
      setState((s) => ({ ...s, error: errorText(err), loading: false }));
    }
  }, []);

  const ensure = useCallback((fetcher: () => Promise<T>) => {
    if (settled.current === "empty") void load(fetcher);
  }, [load]);

  const patch = useCallback((change: (data: T) => T) => {
    setState((s) => (s.data === null ? s : { ...s, data: change(s.data) }));
  }, []);

  return useMemo(() => ({ ...state, load, ensure, patch }), [state, load, ensure, patch]);
}
