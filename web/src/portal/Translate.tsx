import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { Link, useSearchParams } from "react-router";
import { Icon } from "../components/Icon";
import { ApiError, apiUrl, errorText, request } from "../lib/api";
import { onlyDigits } from "../lib/format";
import { useTitle } from "../lib/useTitle";
import { DocumentTranslate } from "./DocumentTranslate";
import { usePortal } from "./PortalContext";

interface Translation {
  gr_code: string;
  filename?: string;
  original_pdf_url: string;
  translated_pdf_url: string;
  original_preview_url: string;
  translated_preview_url: string;
}
interface Result { data: Translation; at: number; seconds: number }

/** Translate a GR by its number (/translate?code=…), or your own document (/translate?doc=new, then ?doc=<id>). */
export function Translate() {
  useTitle("Translate · MahaSandesh");
  const [params, setParams] = useSearchParams();
  const doc = params.get("doc");
  return (
    <div className="container tight narrow" style={{ maxWidth: 1080 }}>
      <div className="card-head" style={{ alignItems: "flex-start" }}>
        <span className="tile tile-lg"><Icon name="translate" size={22} /></span>
        <div>
          <h1 className="page-title">Translate</h1>
          <p className="page-lead">Read a GR or your own document in English. The original stays the valid text.</p>
        </div>
      </div>
      <div className="seg translate-what" role="group" aria-label="What to translate">
        <button type="button" aria-pressed={doc === null} onClick={() => { if (doc !== null) setParams({}); }}>A GR</button>
        <button type="button" aria-pressed={doc !== null} onClick={() => { if (doc === null) setParams({ doc: "new" }); }}>Your document</button>
      </div>
      {doc === null ? <GrTranslate linked={onlyDigits(params.get("code"))} /> : <DocumentTranslate id={doc === "new" ? null : doc} onOpen={(id) => setParams({ doc: id ?? "new" })} />}
    </div>
  );
}

function GrTranslate({ linked }: { linked: string }) {
  const token = usePortal().session?.token;
  const [text, setText] = useState(linked);
  const [working, setWorking] = useState<{ code: string; started: number } | null>(null);
  const [error, setError] = useState("");
  const [signIn, setSignIn] = useState<string | null>(null); // the GR that needs a sign-in
  const [invalid, setInvalid] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const last = useRef("");
  const resultBox = useRef<HTMLElement>(null);

  const translate = useCallback(async (raw: string) => {
    const code = onlyDigits(raw);
    setError("");
    setSignIn(null);
    if (code.length !== 18) {
      setError(code
        ? `GR numbers have 18 digits; this one has ${code.length}. Copy it from the GR's page or PDF name on gr.maharashtra.gov.in.`
        : "Enter the 18-digit GR number.");
      setInvalid(true);
      input.current?.focus();
      return;
    }
    setInvalid(false);
    setResult(null);
    last.current = code;
    const started = Date.now();
    setWorking({ code, started });
    const current = () => last.current === code; // a newer request replaces this one
    try {
      const data = await request<Translation>("/api/translation/process", { method: "POST", body: { gr_code: code }, token });
      const at = Date.now();
      if (current()) setResult({ data, at, seconds: Math.max(1, Math.round((at - started) / 1000)) });
    } catch (err) {
      if (!current()) return;
      setError(explain(err, code));
      if (err instanceof ApiError && err.status === 401) setSignIn(code);
    } finally {
      if (current()) setWorking(null);
    }
  }, [token]);

  // A link such as /translate?code=… starts straight away.
  useEffect(() => {
    if (!linked || linked === last.current) return;
    setText(linked);
    void translate(linked);
  }, [linked, translate]);

  useEffect(() => {
    if (result) resultBox.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [result]);

  return (
    <>
      <form className="panel translate-form" noValidate onSubmit={(e) => { e.preventDefault(); void translate(text); }}>
        <div className="field">
          <label htmlFor="tr-code">GR number</label>
          <input ref={input} id="tr-code" className="input num" type="text" inputMode="numeric" placeholder="For example 202612071153183116" aria-describedby="tr-hint" aria-invalid={invalid || undefined} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <button className="btn btn-primary btn-lg" type="submit" disabled={!!working} aria-busy={!!working}><Icon name="translate" size={18} />Translate</button>
        <span id="tr-hint" className="small muted" style={{ flexBasis: "100%" }}>Paste the 18-digit number from gr.maharashtra.gov.in. Most GRs take 10 to 40 seconds. Long GRs with many tables can take up to 3 minutes.</span>
      </form>
      {working && <Working key={working.started} {...working} />}
      {error && <div className="notice notice-bad" role="alert"><Icon name="alert" /><span>{error}{signIn && <> <Link to={`/sign-in?next=${encodeURIComponent(`/translate?code=${signIn}`)}`}>Sign in</Link></>}</span></div>}
      {result && <ResultPanel result={result} ref={resultBox} />}
    </>
  );
}

function explain(err: unknown, code: string): string {
  const text = errorText(err);
  const status = err instanceof ApiError ? err.status : 0;
  if (status === 404 || /not found|no gr/i.test(text)) return `No GR with number ${code} on gr.maharashtra.gov.in. Check the number and try again.`;
  if (status === 503) return text;
  if (status >= 500) return "The translator is not available right now. Please try again in a few minutes.";
  return text;
}

function Working({ code, started }: { code: string; started: number }) {
  const [now, setNow] = useState(started);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const s = Math.round((now - started) / 1000);
  return (
    <div className="panel panel-pad stack" style={{ gap: 10 }} role="status">
      <span className="status status-neutral" style={{ alignSelf: "flex-start" }}>Working</span>
      <span style={{ fontWeight: 600 }}>{s < 5 ? `Fetching GR ${code}` : `Translating GR ${code}: ${s} s so far`}</span>
      <div className="progress"><span /></div>
      <span className="small muted">Keep this page open. If you leave, paste the same number later: finished translations come back straight away.</span>
    </div>
  );
}

function ResultPanel({ result: { data, at, seconds }, ref }: { result: Result; ref: Ref<HTMLElement> }) {
  const original = apiUrl(data.original_pdf_url);
  const english = apiUrl(data.translated_pdf_url);
  return (
    <section ref={ref} className="panel" aria-labelledby="tr-res-h">
      <div className="list-head">
        <div className="stack" style={{ flex: "1 1 320px", gap: 2 }}>
          <h2 id="tr-res-h" className="h2">GR <span className="num">{data.gr_code}</span></h2>
          <span className="small muted">Page 1 shown. Download the PDFs for every page.</span>
        </div>
        <span className="status status-ok"><Icon name="check" />Translated in {seconds} s</span>
      </div>
      <div className="compare">
        <figure>
          <figcaption><span>Original <span lang="mr" className="muted" style={{ fontWeight: 500 }}>मराठी</span></span><a href={original} target="_blank" rel="noopener"><Icon name="download" />Original PDF</a></figcaption>
          <a href={original} target="_blank" rel="noopener"><img src={`${apiUrl(data.original_preview_url)}?t=${at}`} alt="Page 1 of the original Marathi GR" /></a>
        </figure>
        <figure>
          <figcaption><span>Translation <span className="muted" style={{ fontWeight: 500 }}>English</span></span><a href={english} target="_blank" rel="noopener" download={data.filename || `GR_${data.gr_code}_English.pdf`}><Icon name="download" />Download PDF</a></figcaption>
          <a href={english} target="_blank" rel="noopener"><img src={`${apiUrl(data.translated_preview_url)}?t=${at}`} alt="Page 1 of the English translation" /></a>
        </figure>
      </div>
      <p className="small muted" style={{ margin: 0, padding: "0 20px 20px" }}>Machine translation for reading only. For any legal or official use, rely on the Marathi original.</p>
    </section>
  );
}
