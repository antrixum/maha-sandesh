import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Icon } from "../components/Icon";
import { request } from "../lib/api";
import { EXAMPLES } from "./chatApi";
import { deptName, grDate, translatePath } from "./format";
import type { Gr } from "./types";

/** A question typed on the landing page, asked for real once they have signed in (Chat reads it). */
export const ASK_DRAFT_KEY = "ms_ask_draft";


interface Stats { grs: number; grs_this_week: number; departments: number; documents_cited: number }

/** Ask, for someone not signed in: what MahaSandesh does, with a question box that leads to sign-in. */
export function Landing() {
  return (
    <div className="landing">
      <Hero />
      <div className="container landing-body">
        <Figures />
        <HowItWorks />
        <Features />
        <FinalCall />
      </div>
    </div>
  );
}

function Hero() {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [hint, setHint] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setHint((h) => (h + 1) % EXAMPLES.length), 4000);
    return () => window.clearInterval(timer);
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = text.trim();
    if (q) sessionStorage.setItem(ASK_DRAFT_KEY, q.slice(0, 1000));
    navigate("/sign-in?next=/");
  }

  return (
    <section className="hero-band" aria-labelledby="landing-h">
      <div className="hero-inner">
        <div className="hero-copy">
          <span className="tag"><Icon name="shield" size={14} />Free · English and मराठी</span>
          <h1 id="landing-h">Ask anything about Maharashtra government decisions</h1>
          <p className="hero-lead">Answers written only from official Government Resolutions, with the GR and page behind every statement. Ask in English or Marathi.</p>
          <form className="ask-box" onSubmit={submit} role="search">
            <label htmlFor="landing-q" className="sr-only">Your question</label>
            <Icon name="msg" size={20} />
            <input id="landing-q" type="text" autoComplete="off" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)}
              placeholder={EXAMPLES[hint].q} lang={!text ? EXAMPLES[hint].lang : undefined} />
            <button className="btn btn-primary btn-lg" type="submit">Ask<Icon name="arrow" size={18} /></button>
          </form>
          <div className="try">
            <span className="small muted">Try:</span>
            {EXAMPLES.map((e) => (
              <button key={e.q} type="button" className="try-chip" lang={e.lang} onClick={() => setText(e.q)}>{e.q}</button>
            ))}
          </div>
          <p className="small muted hero-note"><Icon name="lock" size={14} />Free with your mobile number. We send a code on WhatsApp; no app to install.</p>
        </div>
        <HeroVisual />
      </div>
    </section>
  );
}

/** An answer card citing a GR page, drawn rather than invented: the answer text is shown as lines. */
function HeroVisual() {
  return (
    <div className="hero-visual" aria-hidden="true">
      <svg viewBox="0 0 460 420" className="hero-svg">
        <defs>
          <linearGradient id="lp-fade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FFFFFF" />
            <stop offset="1" stopColor="#F2F7FF" />
          </linearGradient>
          <filter id="lp-shadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="8" stdDeviation="10" floodColor="#1E3A6E" floodOpacity="0.14" />
          </filter>
        </defs>
        {/* The GR, behind */}
        <g transform="translate(232 24) rotate(4)" filter="url(#lp-shadow)">
          <rect width="200" height="270" rx="6" fill="url(#lp-fade)" stroke="#E3E1DB" />
          <circle cx="100" cy="30" r="12" fill="none" stroke="#1E3A6E" strokeWidth="2" opacity="0.5" />
          <rect x="60" y="50" width="80" height="6" rx="3" fill="#1E3A6E" opacity="0.35" />
          <rect x="40" y="62" width="120" height="5" rx="2.5" fill="#8F95A1" opacity="0.4" />
          {[90, 102, 114, 126].map((y) => <rect key={y} x="20" y={y} width={y === 126 ? 110 : 160} height="5" rx="2.5" fill="#8F95A1" opacity="0.35" />)}
          <rect x="14" y="142" width="172" height="44" rx="4" fill="#1E3A6E" opacity="0.1" />
          {[150, 162, 174].map((y) => <rect key={y} x="20" y={y} width={y === 174 ? 120 : 160} height="5" rx="2.5" fill="#1E3A6E" opacity="0.55" />)}
          {[202, 214, 226, 238].map((y) => <rect key={y} x="20" y={y} width={y === 238 ? 90 : 160} height="5" rx="2.5" fill="#8F95A1" opacity="0.35" />)}
          <text x="186" y="262" textAnchor="end" fontSize="10" fill="#5A6170" fontFamily="IBM Plex Sans, sans-serif">page 2</text>
        </g>
        {/* The question */}
        <g filter="url(#lp-shadow)">
          <rect x="96" y="20" width="230" height="48" rx="10" fill="#1E3A6E" />
          <rect x="114" y="34" width="150" height="6" rx="3" fill="#FFFFFF" opacity="0.9" />
          <rect x="114" y="48" width="100" height="6" rx="3" fill="#FFFFFF" opacity="0.6" />
        </g>
        {/* The answer, citing it */}
        <g filter="url(#lp-shadow)">
          <rect x="20" y="88" width="300" height="200" rx="10" fill="#FFFFFF" stroke="#E3E1DB" />
          <circle cx="44" cy="112" r="11" fill="#E8EEF7" />
          <path d="M39 112l3.5 3.5 7-7" fill="none" stroke="#1E3A6E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="62" y="108" width="110" height="7" rx="3.5" fill="#1B1F27" opacity="0.75" />
          {[136, 150].map((y) => <rect key={y} x="38" y={y} width={y === 150 ? 170 : 262} height="6" rx="3" fill="#5A6170" opacity="0.45" />)}
          <rect x="214" y="145" width="30" height="16" rx="4" fill="#1E3A6E" />
          <text x="229" y="157" textAnchor="middle" fontSize="11" fontWeight="600" fill="#FFFFFF" fontFamily="IBM Plex Sans, sans-serif">1</text>
          {[176, 190].map((y) => <rect key={y} x="38" y={y} width={y === 190 ? 130 : 262} height="6" rx="3" fill="#5A6170" opacity="0.45" />)}
          <rect x="174" y="185" width="30" height="16" rx="4" fill="#E8EEF7" stroke="#1E3A6E" />
          <text x="189" y="197" textAnchor="middle" fontSize="11" fontWeight="600" fill="#1E3A6E" fontFamily="IBM Plex Sans, sans-serif">2</text>
          <line x1="38" y1="218" x2="302" y2="218" stroke="#EEF0F3" />
          <rect x="38" y="232" width="122" height="38" rx="6" fill="#F2F7FF" stroke="#E8EEF7" />
          <rect x="48" y="242" width="14" height="18" rx="2" fill="none" stroke="#1E3A6E" strokeWidth="1.5" />
          <rect x="70" y="243" width="76" height="6" rx="3" fill="#1E3A6E" opacity="0.6" />
          <rect x="70" y="254" width="50" height="5" rx="2.5" fill="#5A6170" opacity="0.4" />
          <rect x="168" y="232" width="122" height="38" rx="6" fill="#F2F7FF" stroke="#E8EEF7" />
          <rect x="178" y="242" width="14" height="18" rx="2" fill="none" stroke="#1E3A6E" strokeWidth="1.5" />
          <rect x="200" y="243" width="76" height="6" rx="3" fill="#1E3A6E" opacity="0.6" />
          <rect x="200" y="254" width="50" height="5" rx="2.5" fill="#5A6170" opacity="0.4" />
        </g>
        {/* Citation 1 points at the passage it comes from */}
        <path d="M244 153 C 280 150, 270 190, 300 192" fill="none" stroke="#1E3A6E" strokeWidth="2" strokeDasharray="4 4" className="cite-line" />
        <circle cx="300" cy="192" r="4" fill="#1E3A6E" />
        {/* Checked */}
        <g transform="translate(40 318)" filter="url(#lp-shadow)">
          <rect width="236" height="40" rx="20" fill="#FFFFFF" stroke="#E3E1DB" />
          <circle cx="22" cy="20" r="12" fill="#E6F4EA" />
          <path d="M16 20l4 4 8-8" fill="none" stroke="#1E6B3A" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <text x="44" y="25" fontSize="13" fontWeight="500" fill="#1B1F27" fontFamily="IBM Plex Sans, sans-serif">Every statement checked</text>
        </g>
      </svg>
    </div>
  );
}

function Figures() {
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    let stale = false;
    request<Stats>("/api/stats").then((s) => { if (!stale) setStats(s); }, () => {});
    return () => { stale = true; };
  }, []);
  const n = (v: number | undefined) => (v === undefined ? "…" : v.toLocaleString("en-IN"));
  const items: [string, string][] = [
    [n(stats?.grs), "GRs saved from gr.maharashtra.gov.in"],
    [n(stats?.grs_this_week), "new GRs in the last 7 days"],
    [n(stats?.departments), "government departments covered"],
    ["10 min", "between checks for new GRs"],
  ];
  return (
    <section className="figures" aria-label="MahaSandesh in figures">
      {items.map(([value, label]) => (
        <div key={label} className="figure"><span className="figure-value">{value}</span><span className="figure-label">{label}</span></div>
      ))}
    </section>
  );
}

const STEPS = [
  { title: "You ask", text: "In English or Marathi, in your own words. Follow-up questions keep the context.", art: <ArtQuestion /> },
  { title: "We find the GRs", text: "Every GR is searched by meaning and by keywords, then the best passages are picked.", art: <ArtSearch /> },
  { title: "The answer is written", text: "Only from those passages, never from general knowledge. Each statement cites its GR and page.", art: <ArtWrite /> },
  { title: "Every statement is checked", text: "Each one is checked against the passage it cites. Anything not supported is left out.", art: <ArtCheck /> },
];

function HowItWorks() {
  return (
    <section className="landing-section" aria-labelledby="how-answer-h">
      <div className="section-head">
        <span className="eyebrow">How an answer is made</span>
        <h2 id="how-answer-h" className="section-title">From your question to the paragraph that answers it</h2>
      </div>
      <ol className="flow">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flow-step">
            <div className="flow-art">{s.art}<span className="flow-no">{i + 1}</span></div>
            <h3>{s.title}</h3>
            <p>{s.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Features() {
  const [grs, setGrs] = useState<Gr[] | null>(null);
  useEffect(() => {
    let stale = false;
    request<{ grs?: Gr[] }>("/api/grs?limit=4").then((d) => { if (!stale) setGrs(d.grs ?? []); }, () => { if (!stale) setGrs([]); });
    return () => { stale = true; };
  }, []);
  return (
    <section className="landing-section" aria-labelledby="more-h">
      <div className="section-head">
        <span className="eyebrow">More than answers</span>
        <h2 id="more-h" className="section-title">Never miss a GR that concerns you</h2>
      </div>
      <div className="feature-grid">
        <article className="panel feature">
          <ArtWhatsApp />
          <h3>GR alerts on WhatsApp</h3>
          <p>Choose your work, departments and district. When a matching GR is published, you get a short summary and the PDF the same day.</p>
          <Link className="btn btn-primary" to="/alerts"><Icon name="bell" />Get free alerts</Link>
        </article>
        <article className="panel feature">
          <ArtTranslate />
          <h3>Read any GR in English</h3>
          <p>Most GRs are only in Marathi. Open one in English, laid out like the original, with official terms kept consistent.</p>
          <Link className="btn" to="/translate"><Icon name="translate" />Translate a GR</Link>
        </article>
        <article className="panel feature feature-live">
          <div className="live-head"><span className="live-dot" />Published recently</div>
          <ul className="live-list">
            {grs === null ? Array.from({ length: 4 }, (_, i) => <li key={i}><div className="skeleton" /><div className="skeleton" style={{ width: "50%", marginTop: 6 }} /></li>)
              : grs.length ? grs.map((g) => (
                <li key={g.code}>
                  <Link to={translatePath(g.code)} className="live-title">{g.title}</Link>
                  <span className="tiny muted">{deptName(g.department)} · {grDate(g.date)}</span>
                </li>
              ))
              : <li className="small muted">The latest GRs appear here.</li>}
          </ul>
          <Link className="btn" to="/latest"><Icon name="list" />See all latest GRs</Link>
        </article>
      </div>
    </section>
  );
}

function FinalCall() {
  return (
    <section className="final-call" aria-labelledby="final-h">
      <div>
        <h2 id="final-h">Ask your first question</h2>
        <p>Free with your mobile number. Answers you can check, from the GRs themselves.</p>
      </div>
      <div className="row-wrap gap-8">
        <Link className="btn btn-lg btn-light" to="/sign-in?next=/"><Icon name="login" />Sign in to ask</Link>
        <Link className="btn btn-lg btn-ghost-light" to="/alerts">Create a free profile</Link>
      </div>
    </section>
  );
}

// ---- Small drawings for the steps and features (navy only, like the rest of the site) ----

const N = "#1E3A6E";
const T = "#E8EEF7";
const W = "#F2F7FF";

function ArtQuestion() {
  return (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <rect x="10" y="14" width="78" height="44" rx="10" fill={N} />
      <path d="M26 58 l-6 14 l18 -14z" fill={N} />
      <rect x="22" y="28" width="50" height="5" rx="2.5" fill="#fff" opacity="0.9" />
      <rect x="22" y="40" width="34" height="5" rx="2.5" fill="#fff" opacity="0.6" />
      <rect x="58" y="44" width="52" height="34" rx="9" fill={T} />
      <text x="84" y="67" textAnchor="middle" fontSize="16" fontWeight="600" fill={N} fontFamily="IBM Plex Sans Devanagari, sans-serif">अ / A</text>
    </svg>
  );
}

function ArtSearch() {
  return (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(${14 + i * 12} ${10 + i * 8})`}>
          <rect width="52" height="64" rx="4" fill={i === 2 ? "#fff" : W} stroke={i === 2 ? N : "#C9D4E6"} />
          {i === 2 && [12, 20, 28, 36].map((y) => <rect key={y} x="8" y={y} width={y === 36 ? 24 : 36} height="4" rx="2" fill={N} opacity={y === 20 ? 0.8 : 0.3} />)}
        </g>
      ))}
      <circle cx="86" cy="48" r="15" fill="#fff" fillOpacity="0.7" stroke={N} strokeWidth="4" />
      <path d="M97 59 l13 13" stroke={N} strokeWidth="6" strokeLinecap="round" />
    </svg>
  );
}

function ArtWrite() {
  return (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <rect x="14" y="10" width="72" height="72" rx="6" fill="#fff" stroke="#C9D4E6" />
      {[24, 36, 48, 60].map((y) => <rect key={y} x="24" y={y} width={y === 60 ? 30 : 46} height="5" rx="2.5" fill="#5A6170" opacity="0.35" />)}
      <rect x="62" y="33" width="16" height="11" rx="3" fill={N} />
      <rect x="40" y="57" width="16" height="11" rx="3" fill={T} stroke={N} />
      <path d="M92 66 l18 -30 l6 4 l-18 30 l-8 4z" fill={N} />
      <path d="M90 74 l2 -8 l6 4z" fill={T} />
    </svg>
  );
}

function ArtCheck() {
  return (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <rect x="10" y="12" width="70" height="66" rx="6" fill="#fff" stroke="#C9D4E6" />
      {[[24, true], [38, true], [52, false]].map(([y, ok]) => (
        <g key={String(y)}>
          <rect x="20" y={Number(y)} width="42" height="5" rx="2.5" fill="#5A6170" opacity={ok ? 0.4 : 0.15} />
          {ok ? <path d={`M66 ${Number(y) + 2.5} l3 3 l6 -6`} fill="none" stroke="#1E6B3A" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            : <path d={`M66 ${Number(y) - 1} l7 7 M73 ${Number(y) - 1} l-7 7`} stroke="#A12A2A" strokeWidth="2" strokeLinecap="round" opacity="0.7" />}
        </g>
      ))}
      <path d="M92 18 l20 8 v18 c0 14 -9 22 -20 27 c-11 -5 -20 -13 -20 -27 v-18z" fill={N} />
      <path d="M84 44 l6 6 l11 -12" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ArtWhatsApp() {
  return (
    <svg viewBox="0 0 280 150" className="feature-art" aria-hidden="true">
      <rect x="0" y="0" width="280" height="150" rx="8" fill={W} />
      <rect x="84" y="12" width="112" height="150" rx="16" fill="#fff" stroke="#C9D4E6" strokeWidth="2" />
      <rect x="84" y="12" width="112" height="26" rx="16" fill={N} />
      <rect x="84" y="28" width="112" height="10" fill={N} />
      <circle cx="102" cy="25" r="7" fill="#fff" opacity="0.9" />
      <rect x="114" y="21" width="46" height="5" rx="2.5" fill="#fff" opacity="0.85" />
      <g>
        <rect x="94" y="48" width="92" height="74" rx="8" fill={T} />
        <rect x="102" y="57" width="40" height="5" rx="2.5" fill={N} opacity="0.85" />
        {[68, 77, 86].map((y) => <rect key={y} x="102" y={y} width={y === 86 ? 50 : 74} height="4" rx="2" fill="#5A6170" opacity="0.45" />)}
        <rect x="102" y="97" width="50" height="16" rx="4" fill="#fff" stroke={N} />
        <text x="127" y="108.5" textAnchor="middle" fontSize="9" fontWeight="600" fill={N} fontFamily="IBM Plex Sans, sans-serif">PDF</text>
      </g>
      <g transform="translate(206 26)">
        <circle cx="18" cy="18" r="18" fill={N} />
        <path d="M12 19a6 6 0 0 1 12 0c0 5 2.5 6.5 2.5 6.5h-17s2.5-1.5 2.5-6.5M16 29h4" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="30" cy="6" r="6" fill="#A12A2A" />
      </g>
    </svg>
  );
}

function ArtTranslate() {
  return (
    <svg viewBox="0 0 280 150" className="feature-art" aria-hidden="true">
      <rect x="0" y="0" width="280" height="150" rx="8" fill={W} />
      <g transform="translate(30 20) rotate(-3)">
        <rect width="88" height="112" rx="4" fill="#fff" stroke="#C9D4E6" />
        <text x="44" y="24" textAnchor="middle" fontSize="12" fontWeight="600" fill={N} fontFamily="IBM Plex Sans Devanagari, sans-serif">शासन निर्णय</text>
        {[38, 50, 62, 74, 86].map((y) => <rect key={y} x="12" y={y} width={y === 86 ? 40 : 64} height="5" rx="2.5" fill="#8F95A1" opacity="0.45" />)}
      </g>
      <g transform="translate(140 75)">
        <circle r="16" fill={N} />
        <path d="M-6 0h12M2 -5l5 5-5 5" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <g transform="translate(164 20) rotate(3)">
        <rect width="88" height="112" rx="4" fill="#fff" stroke={N} strokeWidth="1.5" />
        <text x="44" y="24" textAnchor="middle" fontSize="12" fontWeight="600" fill={N} fontFamily="IBM Plex Sans, sans-serif">English</text>
        {[38, 50, 62, 74, 86].map((y) => <rect key={y} x="12" y={y} width={y === 86 ? 40 : 64} height="5" rx="2.5" fill={N} opacity="0.4" />)}
      </g>
    </svg>
  );
}
