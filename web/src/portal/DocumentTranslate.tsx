import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { Link } from "react-router";
import { Icon } from "../components/Icon";
import { ApiError, errorText } from "../lib/api";
import { usePortal } from "./PortalContext";

interface DocumentJob {
  id: string;
  name: string;
  status: "working" | "done" | "failed";
  /** A Word file has no pages, so it is translated in parts. */
  unit: "page" | "part";
  pages: number;
  pages_done: number;
  failed_pages: number[];
  error: string | null;
  seconds: number | null;
  has_original_preview: boolean;
}

const MAX_MB = 20;
const ACCEPT = ".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";
const base = (id: string) => `/api/translation/documents/${id}`;

/** Upload a document and read it in English. The job's id is in the address, so a reload comes back to it. */
export function DocumentTranslate({ id, onOpen }: { id: string | null; onOpen: (id: string | null) => void }) {
  const { session } = usePortal();
  if (!session) {
    return (
      <div className="panel panel-pad stack" style={{ gap: 12, alignItems: "flex-start" }}>
        <h2 className="h2">Sign in to translate your own document</h2>
        <p className="muted" style={{ margin: 0 }}>Upload a PDF, Word file or photo and get it in English. Only you can see it. Translating a GR by its number needs no sign-in.</p>
        <Link className="btn btn-primary" to={`/sign-in?next=${encodeURIComponent(`/translate?doc=${id ?? "new"}`)}`}><Icon name="login" />Sign in</Link>
      </div>
    );
  }
  return id ? <Job key={id} id={id} onAnother={() => onOpen(null)} /> : <Upload onStarted={onOpen} />;
}

function Upload({ onStarted }: { onStarted: (id: string) => void }) {
  const { authed } = usePortal();
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);

  function choose(picked: File | null | undefined) {
    if (!picked || busy) return;
    setError("");
    if (picked.size > MAX_MB * 1024 * 1024) {
      setFile(null);
      return setError(`The file is larger than ${MAX_MB} MB.`);
    }
    if (!/\.(pdf|docx|jpe?g|png)$/i.test(picked.name)) {
      setFile(null);
      return setError("This file type can't be translated. Upload a PDF, a Word file (.docx), or a JPG or PNG image.");
    }
    setFile(picked);
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    choose(e.dataTransfer.files[0]);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError("Choose a file to translate.");
    setBusy(true);
    setError("");
    try {
      const job = await authed<DocumentJob>("/api/translation/documents", { method: "POST", body: file, headers: { "X-File-Name": encodeURIComponent(file.name) } });
      if (shown.current) onStarted(job.id); // not if they have moved to another page meanwhile
    } catch (err) {
      setError(err instanceof ApiError && err.status === 413 ? `The file is larger than ${MAX_MB} MB.` : errorText(err));
      setBusy(false);
    }
  }

  return (
    <>
      <form className="panel panel-pad stack" style={{ gap: 14 }} noValidate onSubmit={submit}>
        <label className={`drop${over ? " over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
          <input type="file" accept={ACCEPT} aria-describedby="doc-hint" disabled={busy} onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
          <Icon name="file" size={26} />
          <span className="drop-name">{file ? file.name : "Choose a file, or drop it here"}</span>
          <span className="small muted">{file ? `${size(file.size)}. Click to choose another.` : `PDF, Word (.docx), JPG or PNG, up to ${MAX_MB} MB and 30 pages`}</span>
        </label>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn btn-primary btn-lg" type="submit" disabled={busy || !file} aria-busy={busy}><Icon name="translate" size={18} />{busy ? "Uploading" : "Translate"}</button>
          <span id="doc-hint" className="small muted" style={{ flex: "1 1 320px" }}>Marathi, Hindi and other languages to English; scans and photos work too. Only you can see it. Your file is deleted once translated; the translation and a picture of page 1 after 24 hours.</span>
        </div>
      </form>
      {error && <div className="notice notice-bad" role="alert"><Icon name="alert" /><span>{error}</span></div>}
    </>
  );
}

function Job({ id, onAnother }: { id: string; onAnother: () => void }) {
  const { authed } = usePortal();
  const [job, setJob] = useState<DocumentJob | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let misses = 0;
    async function check() {
      try {
        const next = await authed<DocumentJob>(base(id));
        if (stopped) return;
        misses = 0;
        setJob(next);
        if (next.status === "working") timer = window.setTimeout(check, 2000);
      } catch (err) {
        if (stopped) return;
        const status = err instanceof ApiError ? err.status : 0;
        // A short break in the connection or a restart: the work goes on, so keep asking.
        if ((status === 0 || status >= 500) && ++misses < 10) timer = window.setTimeout(check, 3000);
        else if (status !== 401) setError(errorText(err));
      }
    }
    void check();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [authed, id]);

  const problem = error || (job?.status === "failed" ? job.error || "This document could not be translated." : "");
  const another = <button type="button" className="btn" onClick={onAnother}><Icon name="plus" />Translate another document</button>;
  if (problem) {
    return (
      <>
        <div className="notice notice-bad" role="alert"><Icon name="alert" /><span>{job && <strong>{job.name}: </strong>}{problem}</span></div>
        <div>{another}</div>
      </>
    );
  }
  if (!job) return <p className="muted" role="status">Loading…</p>;
  if (job.status === "working") {
    return (
      <div className="panel panel-pad stack" style={{ gap: 10 }}>
        <span className="status status-neutral" style={{ alignSelf: "flex-start" }}>Working</span>
        <span style={{ fontWeight: 600, overflowWrap: "anywhere" }}>Translating {job.name}</span>
        <div className="progress">{job.pages_done ? <span className="part" style={{ width: `${(100 * job.pages_done) / job.pages}%` }} /> : <span />}</div>
        <span className="small muted" role="status">{job.pages_done} of {job.pages} {job.unit}{job.pages === 1 ? "" : "s"} done. You can reload this page or come back to its address later.</span>
      </div>
    );
  }
  return <><Result job={job} /><div>{another}</div></>;
}

function Result({ job }: { job: DocumentJob }) {
  const { authed } = usePortal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLElement>(null);
  useEffect(() => box.current?.scrollIntoView({ behavior: "smooth", block: "start" }), []);

  // The files need the session, so they are fetched and saved from here rather than linked to.
  async function download() {
    setBusy(true);
    setError("");
    try {
      const pdf = await authed<Blob>(`${base(job.id)}/translated.pdf`, { file: true });
      const url = URL.createObjectURL(pdf);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${job.name.replace(/\.[^.]+$/, "")}_English.pdf`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const missing = job.failed_pages;
  return (
    <section ref={box} className="panel" aria-labelledby="doc-res-h">
      <div className="list-head">
        <div className="stack" style={{ flex: "1 1 320px", gap: 2 }}>
          <h2 id="doc-res-h" className="h2" style={{ overflowWrap: "anywhere" }}>{job.name}</h2>
          <span className="small muted">Page 1 shown. Download the PDF for the whole translation; it is deleted after 24 hours.</span>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => void download()} disabled={busy} aria-busy={busy}><Icon name="download" />Download PDF</button>
      </div>
      {(error || missing.length > 0) && (
        <div className="stack" style={{ gap: 8, padding: "16px 20px 0" }}>
          {error && <div className="notice notice-bad" role="alert"><Icon name="alert" /><span>{error}</span></div>}
          {missing.length > 0 && <div className="notice notice-warn"><Icon name="alert" /><span>{job.unit === "page" ? "Page" : "Part"}{missing.length > 1 ? "s" : ""} {missing.join(", ")} of the original could not be translated. The PDF marks where.</span></div>}
        </div>
      )}
      <div className="compare" style={job.has_original_preview ? undefined : { gridTemplateColumns: "minmax(0, 1fr)" }}>
        {job.has_original_preview && <figure><figcaption>Original</figcaption><Preview path={`${base(job.id)}/original.png`} alt="Page 1 of your document" /></figure>}
        <figure><figcaption>Translation</figcaption><Preview path={`${base(job.id)}/translated.png`} alt="Page 1 of the English translation" /></figure>
      </div>
      <p className="small muted" style={{ margin: 0, padding: "0 20px 20px" }}>Machine translation for reading only. For any legal or official use, rely on the original.</p>
    </section>
  );
}

function Preview({ path, alt }: { path: string; alt: string }) {
  const { authed } = usePortal();
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let url = "";
    let stopped = false;
    authed<Blob>(path, { file: true }).then((blob) => {
      if (stopped) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    }, () => { if (!stopped) setFailed(true); });
    return () => { stopped = true; if (url) URL.revokeObjectURL(url); };
  }, [authed, path]);
  if (failed) return <p className="small muted" style={{ padding: 14, margin: 0 }}>The preview could not be loaded.</p>;
  return src ? <img src={src} alt={alt} /> : <div style={{ aspectRatio: "210 / 297" }} />;
}

function size(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
