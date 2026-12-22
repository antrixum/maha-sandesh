import { ApiError, apiUrl, type ApiErrorData } from "../lib/api";

/** The chat's data, as api/chat.js gives it. */
export interface ChatSource {
  n: number;
  passage_id: string;
  doc_id: string | null;
  doc_type: string;
  gr_number: string;
  title: string;
  title_en: string | null;
  url: string | null;
  published_at: string | null;
  page_from: number;
  page_to: number;
  section: string | null;
  para: string | null;
  text: string;
}

export interface ChatAnswer {
  status: "answered" | "partial" | "no_evidence";
  lang: "en" | "mr";
  note: string | null;
  claims: { text: string; sources: number[] }[];
  sources: ChatSource[];
}

export type Rating = "helpful" | "wrong" | "missing";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  created_at: string;
  answer?: ChatAnswer;
  feedback?: { rating: Rating; comment: string | null } | null;
}

export interface Conversation { id: string; title: string; created_at: string; updated_at: string }

export interface ChatStatus {
  available: boolean;
  code: "chat_off" | "daily_limit" | "spend_limit" | null;
  message: string | null;
  used: number;
  limit: number;
  left: number;
  resets_at: string;
}

export type Step = "search" | "write" | "check" | "rewrite";

export type AskEvent =
  | { type: "start"; conversation: Conversation; question: ChatMessage; left: number; limit: number }
  | { type: "step"; step: Step }
  | { type: "answer"; message: ChatMessage }
  | { type: "error"; error: string; code: string; conversation_deleted?: boolean };

export const STEP_TEXT: Record<Step, string> = {
  search: "Searching the GRs…",
  write: "Writing the answer from the GRs found…",
  check: "Checking each statement against its GR…",
  rewrite: "A statement was not supported. Writing the answer again…",
};

/**
 * Asks a question; calls onEvent for each line the API streams. A refusal before the
 * answer starts (not signed in, a limit, a busy person) throws ApiError with the API's data.
 */
export async function ask(token: string, body: { question: string; conversation_id?: string }, onEvent: (e: AskEvent) => void): Promise<void> {
  let res: Response;
  try {
    res = await fetch(apiUrl("/api/chat/ask"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, {}, "No connection. Check your internet and try again.");
  }
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as ApiErrorData;
    throw new ApiError(res.status, data, "Something went wrong. Please try again.");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let ended = false;
  const handle = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as AskEvent;
    if (event.type === "answer" || event.type === "error") ended = true;
    onEvent(event);
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let at;
      while ((at = buffer.indexOf("\n")) >= 0) {
        handle(buffer.slice(0, at));
        buffer = buffer.slice(at + 1);
      }
    }
    handle(buffer);
  } catch {
    if (!ended) onEvent({ type: "error", code: "connection", error: "The connection was lost. Your answer may still be saved: reopen this conversation in a minute." });
    return;
  }
  if (!ended) onEvent({ type: "error", code: "connection", error: "The answer did not arrive. Reopen this conversation in a minute: it may have been saved." });
}

/** "GR 202612…" or "Circular C-12" for a source. */
export function sourceLabel(s: Pick<ChatSource, "doc_type" | "gr_number">): string {
  const kind = s.doc_type === "gr" || !s.doc_type ? "GR" : s.doc_type.charAt(0).toUpperCase() + s.doc_type.slice(1);
  return `${kind} ${s.gr_number}`;
}

export function pagesText(s: Pick<ChatSource, "page_from" | "page_to">): string {
  return s.page_to > s.page_from ? `pages ${s.page_from}–${s.page_to}` : `page ${s.page_from}`;
}

/** Our copy of the document, opened at the page; the official link if we have no copy. */
export function sourceLink(s: ChatSource): string | null {
  if (s.doc_id) return `${apiUrl(`/api/kb/documents/${s.doc_id}/file`)}#page=${s.page_from}`;
  return s.url ? `${s.url}#page=${s.page_from}` : null;
}

export const hasDevanagari = (text: string) => /[\u0900-\u097f]/.test(text);

/** Example questions the chat can answer from GRs it has (shown on the landing page and the empty chat). */
export const EXAMPLES = [
  { lang: "en", q: "From which academic year can the aided ashram school at Rohile in Trimbakeshwar start classes 11 and 12?" },
  { lang: "mr", q: "महाराष्ट्र जीवन प्राधिकरणाच्या ८० वर्षांवरील निवृत्तीवेतनधारकांना निवृत्तीवेतनातील वाढ लागू आहे का?" },
  { lang: "en", q: "Which GRs this month sanction funds for school buildings?" },
];
