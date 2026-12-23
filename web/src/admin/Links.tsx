import { useCallback, useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { apiUrl, errorText } from "../lib/api";
import { useConsole } from "./ConsoleContext";
import { count } from "./format";
import { SessionExpired } from "./session";
import { EmptyState } from "./ui";

/** GET /api/admin/knowledge/links (knowledge/graph.py links_to_review, links.py progress). */
interface DocLink {
  doc_id: string; external_id: string; doc_type: string; title: string; title_en: string | null; node_id: string; node: string;
  relation: "issued_by" | "about" | "cites" | "applies"; how: "source" | "rule" | "ai" | "person"; confidence: number;
  evidence: string | null; page_no: number | null; review: string;
}
interface LinksData { counts: { review: string; how: string; n: number }[]; links: DocLink[]; enabled: boolean; to_link: number; error: string | null }

const RELATION: Record<DocLink["relation"], string> = { issued_by: "issued by", about: "is about", cites: "cites", applies: "concerns" };
const HOW: Record<DocLink["how"], string> = { source: "from its site", rule: "found by rule", ai: "read by AI", person: "checked by a person" };

/** Which departments and Acts documents are linked to: those a person must decide, or a sample to check (M.08). */
export function LinksCard() {
  const { api, toast } = useConsole();
  const [data, setData] = useState<LinksData | null>(null);
  const [error, setError] = useState("");
  const [sample, setSample] = useState(false);
  const [acting, setActing] = useState("");
  const load = useCallback(async () => {
    try {
      setData(await api<LinksData>(`/api/admin/knowledge/links?limit=50${sample ? "&sample=true" : ""}`));
      setError("");
    } catch (err) {
      if (!(err instanceof SessionExpired)) setError(errorText(err));
    }
  }, [api, sample]);
  useEffect(() => { void load(); }, [load]);

  const key = (l: DocLink) => `${l.doc_id} ${l.node_id} ${l.relation}`;
  async function decide(l: DocLink, review: "accepted" | "rejected") {
    setActing(key(l));
    try {
      await api(`/api/admin/knowledge/documents/${l.doc_id}/links`, { method: "POST", body: { node: l.node_id, relation: l.relation, review } });
      setData((d) => d && { ...d, links: d.links.filter((x) => key(x) !== key(l)) });
      toast(review === "accepted" ? `Kept: ${l.node}.` : `Rejected: ${l.node}. It will not be suggested for this document again.`);
    } catch (err) {
      if (!(err instanceof SessionExpired)) toast(`Could not do that: ${errorText(err)}`);
    } finally {
      setActing("");
    }
  }

  const total = (review: string) => (data?.counts ?? []).filter((c) => c.review === review).reduce((n, c) => n + c.n, 0);
  return (
    <section className="card flush" aria-labelledby="links-h">
      <div className="toolbar">
        <h2 id="links-h">Departments and Acts</h2>
        <div className="seg" role="group" aria-label="Which links">
          <button type="button" aria-pressed={!sample} onClick={() => setSample(false)}>To decide{data ? ` (${count(total("waiting"))})` : ""}</button>
          <button type="button" aria-pressed={sample} onClick={() => setSample(true)}>Sample in use</button>
        </div>
        <span className="tiny muted">Each document is linked to the departments it concerns and the Act sections it cites. Unsure links wait here and are not used until you accept them.
          {data && ` ${count(total("accepted"))} in use.`}{data && data.to_link > 0 && ` ${count(data.to_link)} documents still to link${data.enabled ? "" : " (switched off)"}.`}</span>
      </div>
      {error || data?.error ? <p className="tiny bad-text" style={{ padding: "0 16px" }}>{error || `Last problem: ${data?.error}`}</p> : null}
      {data && (data.links.length === 0
        ? <EmptyState title={sample ? "Nothing linked yet" : "Nothing to decide"} text={sample ? "Links appear here as documents are linked." : "Every link found so far was clear."} />
        : (
          <div className="table-scroll">
            <table className="data">
              <thead><tr><th scope="col">Document</th><th scope="col">Link</th><th scope="col">Why</th><th scope="col" className="right">Actions</th></tr></thead>
              <tbody>{data.links.map((l) => (
                <tr key={key(l)}>
                  <td>
                    <div className="gr-title" lang={/[\u0900-\u097f]/.test(l.title_en || l.title) ? "mr" : undefined}>{l.title_en || l.title}</div>
                    <div className="tiny muted">{l.external_id} · <a href={`${apiUrl(`/api/kb/documents/${l.doc_id}/file`)}#page=${l.page_no ?? 1}`} target="_blank" rel="noopener">open PDF{l.page_no ? ` at page ${l.page_no}` : ""}</a></div>
                  </td>
                  <td><span className="muted">{RELATION[l.relation]}</span> <strong>{l.node}</strong><div className="tiny muted">{HOW[l.how]}{l.how === "ai" ? `, ${Math.round(l.confidence * 100)}% sure` : ""}</div></td>
                  <td className="small" lang={l.evidence && /[\u0900-\u097f]/.test(l.evidence) ? "mr" : undefined}>{l.evidence ?? "—"}</td>
                  <td className="right">
                    <div className="row-wrap gap-8" style={{ justifyContent: "flex-end" }}>
                      <button type="button" className="btn btn-xs" disabled={acting === key(l)} onClick={() => void decide(l, "accepted")}><Icon name="check" size={14} />Right</button>
                      <button type="button" className="btn btn-xs btn-danger-line" disabled={acting === key(l)} onClick={() => void decide(l, "rejected")}><Icon name="x" size={14} />Wrong</button>
                    </div>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ))}
    </section>
  );
}
