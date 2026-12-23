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
  /** What was searched: null = everything, "pmc", or one department ("pmc/water"). */
  scope?: string | null;
  /** The asker's own department came first among equally good matches. */
  personal?: { unit: string; name: string; name_mr: string | null } | null;
  /** City departments the sources concern, then ones those work with, and why. */
  departments?: { id: string; name: string; name_mr: string | null; related: boolean; reason: string | null; works_with: string | null }[];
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

export interface Conversation { id: string; title: string; scope?: string | null; created_at: string; updated_at: string }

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
  search: "Searching the documents…",
  write: "Writing the answer from what was found…",
  check: "Checking each statement against its source…",
  rewrite: "A statement was not supported. Writing the answer again…",
};

/**
 * Asks a question; calls onEvent for each line the API streams. A refusal before the
 * answer starts (not signed in, a limit, a busy person) throws ApiError with the API's data.
 */
export async function ask(token: string, body: { question: string; conversation_id?: string; scope: string | null; everyone?: boolean }, onEvent: (e: AskEvent) => void): Promise<void> {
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

const KIND: Record<string, string> = {
  gr: "GR", act: "Act", rule: "Rules", charter: "Citizen charter", disclosure: "Disclosure", decision: "Committee decision", project: "Project",
};
/** What kind of document a source is: "GR", "Act", "Circular"… */
export function sourceKind(s: Pick<ChatSource, "doc_type">): string {
  const type = s.doc_type || "gr";
  return KIND[type] ?? type.charAt(0).toUpperCase() + type.slice(1);
}

/** "GR 202612…" or "Circular C-12" for a source; an Act is known by its title, not by a number. */
export function sourceLabel(s: Pick<ChatSource, "doc_type" | "gr_number">): string {
  return s.doc_type === "act" || s.doc_type === "rule" ? sourceKind(s) : `${sourceKind(s)} ${s.gr_number}`;
}

export function pagesText(s: Pick<ChatSource, "page_from" | "page_to">): string {
  return s.page_to > s.page_from ? `pages ${s.page_from}–${s.page_to}` : `page ${s.page_from}`;
}

/** Our copy of the document, opened at the page; the official link if we have no copy (a project is a web page). */
export function sourceLink(s: ChatSource): string | null {
  if (s.doc_type === "project" && s.url) return s.url;
  if (s.doc_id) return `${apiUrl(`/api/kb/documents/${s.doc_id}/file`)}#page=${s.page_from}`;
  return s.url ? `${s.url}#page=${s.page_from}` : null;
}

export const hasDevanagari = (text: string) => /[\u0900-\u097f]/.test(text);

/** Example questions for Pune Municipal Corporation, answered fully in the run of 23 Dec 2026
 *  (knowledge/evals/pmc_questions.json). Change them only for questions that pass. */
export const PMC_EXAMPLES = [
  { lang: "mr", label: "पुण्यात नवीन नळजोड", q: "पुणे महानगरपालिकेत नवीन नळजोड मिळण्यासाठी किती दिवस लागतात आणि अर्ज फी किती आहे?" },
  { lang: "en", label: "Cutting a tree in Pune", q: "What deposit per tree does PMC take when it permits a tree to be cut down or transplanted?" },
  { lang: "en", label: "Petrol pumps near junctions", q: "Who can relax the required distance of a petrol pump from a road junction under UDCPR?" },
  { lang: "en", label: "Clearing old waste: PMC and the State", q: "How much old waste did PMC clear by biomining in the first phase, and what did the State approve for biomining on 14 December 2026?" },
];

/** Example questions the chat answered fully in the test run of 21 Dec 2026 (knowledge/evals): shown on
 *  the landing page (by their short label) and in the empty chat. Change them only for questions that pass. */
export const EXAMPLES = [
  { lang: "en", label: "Soft loans for sugar factories", q: "Are private sugar factories eligible for interest subsidy under the Soft Loan Scheme 2026?" },
  { lang: "mr", label: "८० वर्षांवरील निवृत्तीवेतनधारक", q: "महाराष्ट्र जीवन प्राधिकरणाच्या ८० वर्षांवरील निवृत्तीवेतनधारकांना निवृत्तीवेतनातील वाढ लागू आहे का?" },
  { lang: "en", label: "Land for irrigation project-affected families", q: "Who heads the state-level committee for allotting alternative land to project-affected persons of irrigation projects?" },
  { lang: "mr", label: "विद्यार्थी अपघात अनुदान योजना", q: "राजीव गांधी विद्यार्थी अपघात सानुग्रह अनुदान योजनेच्या शुद्धीपत्रकात कोणता बदल करण्यात आला आहे?" },
];
