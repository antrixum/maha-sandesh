import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { Icon, type IconName } from "../components/Icon";
import { ROLE_BY_ID } from "../data/reference";
import { request } from "../lib/api";
import { EXAMPLES } from "./chatApi";
import { deptName, deptNameMr, grDate } from "./format";
import type { Gr } from "./types";

/** A question typed on the landing page, asked for real once they have signed in (Chat reads it). */
export const ASK_DRAFT_KEY = "ms_ask_draft";
const LANG_KEY = "ms_lang";
/** A GR number, typed with or without spaces or "GR": opened on Latest GRs, with no sign-in. */
const GR_NUMBER = /^\s*(gr\s*)?[\d\s]{18,}$/i;

type Lang = "en" | "mr";
interface Stats { grs: number; grs_this_week: number; departments: number; documents_cited: number }

// Every word on the page, in both languages.
const TEXT = {
  en: {
    tag: "Free · English and मराठी",
    h1: "Ask anything about Maharashtra government decisions",
    lead: "Answers written only from official Government Resolutions, with the GR and page behind every statement. Ask in English or Marathi.",
    label: "Your question or a GR number", placeholder: "Type your question, or a GR number", ask: "Ask",
    tryLabel: "Try a real question:",
    note: "Free with your mobile number: we send a code on WhatsApp, no app to install. Know the GR number? Type it to open the GR, no sign-in needed.",
    exampleLabel: "A real answer from the chat", answeredOn: "Answered on 21 Dec 2026", checked: "Every statement checked against the GR",
    page: "page", openGr: "Open the GR",
    figures: ["new GRs in the last 7 days", "government departments covered", "documents the chat can cite"],
    figuresLabel: "MahaSandesh in figures",
    whoEyebrow: "Who it's for", whoTitle: "Alerts set up for your work",
    whoLead: "Pick yours: your alerts start with the departments and topics that matter to it. You can change everything afterwards.",
    perWeek: (n: string) => `about ${n} GRs a week`,
    howEyebrow: "How an answer is made", howTitle: "From your question to the paragraph that answers it",
    steps: [
      ["You ask", "In English or Marathi, in your own words. Follow-up questions keep the context."],
      ["We find the GRs", "Every GR is searched by meaning and by keywords, then the best passages are picked."],
      ["The answer is written", "Only from those passages, never from general knowledge. Each statement cites its GR and page."],
      ["Every statement is checked", "Each one is checked against the passage it cites. Anything not supported is left out."],
    ],
    moreEyebrow: "More than answers", moreTitle: "Never miss a GR that concerns you",
    alertsTitle: "GR alerts on WhatsApp", alertsText: "Choose your work, departments and district. When a matching GR is published, you get a short summary and the PDF the same day.", alertsBtn: "Get free alerts",
    trTitle: "Read any GR in English", trText: "Most GRs are only in Marathi. Open one in English, laid out like the original, with official terms kept consistent.", trBtn: "Translate a GR",
    recent: "Published recently", recentEmpty: "The latest GRs appear here.", recentAll: "See all latest GRs",
    finalTitle: "Ask your first question", finalText: "Free with your mobile number. Answers you can check, from the GRs themselves.",
    signIn: "Sign in to ask", getAlerts: "Get WhatsApp alerts",
  },
  mr: {
    tag: "मोफत · मराठी आणि English",
    h1: "महाराष्ट्र शासनाच्या निर्णयांबद्दल काहीही विचारा",
    lead: "उत्तरे फक्त अधिकृत शासन निर्णयांमधूनच लिहिली जातात, आणि प्रत्येक विधानासोबत त्याचा शासन निर्णय व पान दिले जाते. मराठी किंवा इंग्रजीत विचारा.",
    label: "तुमचा प्रश्न किंवा शासन निर्णय क्रमांक", placeholder: "तुमचा प्रश्न किंवा शासन निर्णय क्रमांक लिहा", ask: "विचारा",
    tryLabel: "हे खरे प्रश्न विचारून पाहा:",
    note: "मोबाईल क्रमांकाने मोफत: आम्ही WhatsApp वर कोड पाठवतो, कोणतेही ॲप लागत नाही. शासन निर्णय क्रमांक माहीत आहे? तो लिहा, साइन इन न करता शासन निर्णय उघडेल.",
    exampleLabel: "चॅटचे एक खरे उत्तर", answeredOn: "२१ डिसेंबर २०२६ रोजी दिलेले उत्तर", checked: "प्रत्येक विधान शासन निर्णयाशी तपासलेले",
    page: "पान", openGr: "शासन निर्णय उघडा",
    figures: ["गेल्या ७ दिवसांतील नवीन शासन निर्णय", "शासकीय विभाग", "चॅट संदर्भ देऊ शकेल असे दस्तऐवज"],
    figuresLabel: "महासंदेश आकडेवारी",
    whoEyebrow: "कोणासाठी", whoTitle: "तुमच्या कामानुसार सूचना",
    whoLead: "तुमचे काम निवडा: त्याच्याशी संबंधित विभाग आणि विषयांनुसार तुमच्या सूचना सुरू होतील. नंतर सर्व काही बदलता येते.",
    perWeek: (n: string) => `आठवड्याला सुमारे ${n} शासन निर्णय`,
    howEyebrow: "उत्तर कसे तयार होते", howTitle: "तुमच्या प्रश्नापासून त्याचे उत्तर असलेल्या परिच्छेदापर्यंत",
    steps: [
      ["तुम्ही विचारता", "मराठी किंवा इंग्रजीत, तुमच्या शब्दांत. पुढचे प्रश्न आधीच्या संदर्भासह समजले जातात."],
      ["आम्ही शासन निर्णय शोधतो", "प्रत्येक शासन निर्णय अर्थानुसार आणि शब्दांनुसार शोधला जातो, आणि सर्वात योग्य परिच्छेद निवडले जातात."],
      ["उत्तर लिहिले जाते", "फक्त त्या परिच्छेदांमधूनच, सामान्य माहितीतून कधीच नाही. प्रत्येक विधानासोबत त्याचा शासन निर्णय व पान दिले जाते."],
      ["प्रत्येक विधान तपासले जाते", "प्रत्येक विधान त्याच्या संदर्भ परिच्छेदाशी तपासले जाते. आधार नसलेले काहीही वगळले जाते."],
    ],
    moreEyebrow: "उत्तरांपलीकडे", moreTitle: "तुमच्याशी संबंधित एकही शासन निर्णय चुकवू नका",
    alertsTitle: "WhatsApp वर शासन निर्णयांच्या सूचना", alertsText: "तुमचे काम, विभाग आणि जिल्हा निवडा. जुळणारा शासन निर्णय प्रसिद्ध होताच त्याच दिवशी तुम्हाला थोडक्यात सारांश आणि PDF मिळेल.", alertsBtn: "मोफत सूचना मिळवा",
    trTitle: "कोणताही शासन निर्णय इंग्रजीत वाचा", trText: "बहुतेक शासन निर्णय फक्त मराठीत असतात. मूळ मांडणीसह, अधिकृत संज्ञा कायम ठेवून तो इंग्रजीत उघडा.", trBtn: "शासन निर्णयाचे भाषांतर",
    recent: "नुकतेच प्रसिद्ध", recentEmpty: "नवीन शासन निर्णय येथे दिसतील.", recentAll: "सर्व नवीन शासन निर्णय पाहा",
    finalTitle: "तुमचा पहिला प्रश्न विचारा", finalText: "मोबाईल क्रमांकाने मोफत. तपासता येणारी उत्तरे, थेट शासन निर्णयांमधून.",
    signIn: "साइन इन करून विचारा", getAlerts: "WhatsApp सूचना मिळवा",
  },
} as const;
type Words = (typeof TEXT)[Lang];

// Real answers from the test run of 21 Dec 2026 (knowledge/evals/results/2026-12-21-c12-baseline.json),
// where every check passed: the question, the answer's statements and the GR page they cite.
const EXAMPLE_ANSWER: Record<Lang, { q: string; claims: string[]; gr: string; page: string; title: string }> = {
  en: {
    q: "Are private sugar factories eligible for interest subsidy under the Soft Loan Scheme 2026?",
    claims: [
      "Private sugar factories are not eligible for interest subsidy under the Soft Loan Scheme 2026.",
      "Only loans approved and distributed by banks or financial institutions (NCDC) to cooperative sugar factories up to 31 December 2026 are eligible for the interest subsidy.",
    ],
    gr: "202612111602518447", page: "1", title: "Soft Loan Scheme 2026 for cooperative sugar factories in the State",
  },
  mr: {
    q: "पाटबंधारे प्रकल्पग्रस्तांच्या पर्यायी जमिनीच्या अर्जांवर जिल्हाधिकाऱ्यांनी किती महिन्यांत शिफारस सादर करावी?",
    claims: [
      "सन १९७६ पूर्वीच्या तसेच नंतरच्या पाटबंधारे प्रकल्पातील शिल्लक प्रकल्पग्रस्तांनी पर्यायी जमिनीसाठी अर्ज केला असल्यास, संबंधित जिल्हाधिकाऱ्यांनी त्यांची पात्रता तपासून पुढील ३ महिन्यांत स्पष्ट शिफारस राज्यस्तरीय समितीसमोर सादर करावी.",
    ],
    gr: "202612181816013841", page: "३", title: "Allotment of alternative land to project-affected persons of irrigation projects",
  },
};

const WHO: { role: string; icon: IconName; en: string; mr: string; descMr: string }[] = [
  { role: "CITIZEN_PUBLIC", icon: "users", en: "Farmers and citizens", mr: "शेतकरी व नागरिक", descMr: "शेती व कल्याणकारी योजना, सार्वजनिक सेवा" },
  { role: "BUREAUCRACY_OFFICIALS", icon: "building", en: "Government employees", mr: "शासकीय कर्मचारी", descMr: "सेवा नियम, बदल्या, संवर्ग" },
  { role: "STUDENTS_EDUCATION", icon: "star", en: "Students and teachers", mr: "विद्यार्थी व शिक्षक", descMr: "शिक्षण, भरती, शिष्यवृत्ती" },
  { role: "COMMERCIAL_VENDOR", icon: "tag", en: "Contractors and businesses", mr: "कंत्राटदार व व्यावसायिक", descMr: "निविदा, कामे, खरेदी" },
  { role: "CONSULTANTS_ADVISORY", icon: "file", en: "Advisers, lawyers and journalists", mr: "सल्लागार, वकील व पत्रकार", descMr: "धोरण, नियमन, समित्या" },
];

function startLang(): Lang {
  const saved = localStorage.getItem(LANG_KEY);
  if (saved === "en" || saved === "mr") return saved;
  return navigator.language?.toLowerCase().startsWith("mr") ? "mr" : "en";
}

/** Ask, for someone not signed in: what MahaSandesh does, in English or Marathi, with a question box that leads to sign-in. */
export function Landing() {
  const [lang, setLang] = useState<Lang>(startLang);
  const t = TEXT[lang];
  const choose = (l: Lang) => { setLang(l); localStorage.setItem(LANG_KEY, l); };
  return (
    <div className="landing" lang={lang === "mr" ? "mr" : undefined}>
      <Hero t={t} lang={lang} onLang={choose} />
      <div className="container landing-body">
        <Figures t={t} />
        <Who t={t} lang={lang} />
        <HowItWorks t={t} />
        <Features t={t} lang={lang} />
        <FinalCall t={t} />
      </div>
    </div>
  );
}

function LangSwitch({ lang, onLang }: { lang: Lang; onLang: (l: Lang) => void }) {
  return (
    <div className="lang-switch" role="group" aria-label="Language / भाषा">
      <button type="button" aria-pressed={lang === "en"} onClick={() => onLang("en")} lang="en">English</button>
      <button type="button" aria-pressed={lang === "mr"} onClick={() => onLang("mr")} lang="mr">मराठी</button>
    </div>
  );
}

function Hero({ t, lang, onLang }: { t: Words; lang: Lang; onLang: (l: Lang) => void }) {
  const navigate = useNavigate();
  const [text, setText] = useState("");

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = text.trim();
    if (GR_NUMBER.test(q)) return navigate(`/latest?q=${q.replace(/\D/g, "")}`); // no sign-in to open a GR
    if (q) sessionStorage.setItem(ASK_DRAFT_KEY, q.slice(0, 1000));
    navigate("/sign-in?next=/");
  }

  return (
    <section className="hero-band" aria-labelledby="landing-h">
      <div className="hero-inner">
        <div className="hero-copy">
          <div className="hero-top">
            <span className="tag"><Icon name="shield" size={14} />{t.tag}</span>
            <LangSwitch lang={lang} onLang={onLang} />
          </div>
          <h1 id="landing-h">{t.h1}</h1>
          <p className="hero-lead">{t.lead}</p>
          <form className="ask-box" onSubmit={submit} role="search">
            <label htmlFor="landing-q" className="sr-only">{t.label}</label>
            <Icon name="msg" size={20} />
            <input id="landing-q" type="text" autoComplete="off" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t.placeholder} />
            <button className="btn btn-primary btn-lg" type="submit">{t.ask}<Icon name="arrow" size={18} /></button>
          </form>
          <div className="try">
            <span className="small">{t.tryLabel}</span>
            {EXAMPLES.map((e) => (
              <button key={e.q} type="button" className="try-chip" lang={e.lang} title={e.q} onClick={() => setText(e.q)}>{e.label}</button>
            ))}
          </div>
          <p className="small hero-note"><Icon name="lock" size={14} /><span>{t.note}</span></p>
        </div>
        <ExampleAnswer t={t} lang={lang} />
      </div>
    </section>
  );
}

/** A real answer, as the chat gave it, in place of a drawing: proof before anyone signs in. */
function ExampleAnswer({ t, lang }: { t: Words; lang: Lang }) {
  const a = EXAMPLE_ANSWER[lang];
  return (
    <figure className="example-answer" aria-label={t.exampleLabel}>
      <figcaption className="example-label"><Icon name="msg" size={14} />{t.exampleLabel}</figcaption>
      <p className="example-q" lang={lang === "mr" ? "mr" : "en"}>{a.q}</p>
      <div className="example-a" lang={lang === "mr" ? "mr" : "en"}>
        {a.claims.map((c) => <p key={c}>{c} <span className="cite-chip" aria-label="source 1">1</span></p>)}
        <Link className="example-source" to={`/latest?q=${a.gr}`}>
          <span className="cite-chip">1</span>
          <span className="stack">
            <strong>GR {a.gr} · {t.page} {a.page}</strong>
            <span className="tiny" lang="en">{a.title}</span>
          </span>
          <span className="example-open">{t.openGr}<Icon name="arrow" size={14} /></span>
        </Link>
      </div>
      <div className="example-foot">
        <span className="checked"><Icon name="check" size={14} />{t.checked}</span>
        <span className="tiny">{t.answeredOn}</span>
      </div>
    </figure>
  );
}

function Figures({ t }: { t: Words }) {
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    let stale = false;
    request<Stats>("/api/stats").then((s) => { if (!stale) setStats(s); }, () => {});
    return () => { stale = true; };
  }, []);
  const n = (v: number | undefined) => (v === undefined ? "…" : v.toLocaleString("en-IN"));
  const values = [n(stats?.grs_this_week), n(stats?.departments), n(stats?.documents_cited)];
  return (
    <section className="figures" aria-label={t.figuresLabel}>
      {values.map((value, i) => (
        <div key={t.figures[i]} className="figure"><span className="figure-value">{value}</span><span className="figure-label">{t.figures[i]}</span></div>
      ))}
    </section>
  );
}

function Who({ t, lang }: { t: Words; lang: Lang }) {
  return (
    <section className="landing-section" aria-labelledby="who-h">
      <SectionHead eyebrow={t.whoEyebrow} title={t.whoTitle} id="who-h">{t.whoLead}</SectionHead>
      <ul className="who-grid">
        {WHO.map((w) => {
          const role = ROLE_BY_ID[w.role];
          return (
            <li key={w.role}>
              <Link className="who-card" to={`/alerts?role=${w.role}`}>
                <span className="tile"><Icon name={w.icon} size={20} /></span>
                <strong>{w[lang]}</strong>
                {role && <span className="small">{lang === "mr" ? w.descMr : role.desc}</span>}
                {role && <span className="tiny who-est">{t.perWeek(role.est)}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SectionHead({ eyebrow, title, id, children }: { eyebrow: string; title: string; id: string; children?: ReactNode }) {
  return (
    <div className="section-head">
      <span className="eyebrow">{eyebrow}</span>
      <h2 id={id} className="section-title">{title}</h2>
      {children && <p className="section-lead">{children}</p>}
    </div>
  );
}

const STEP_ART = [<ArtQuestion key="q" />, <ArtSearch key="s" />, <ArtWrite key="w" />, <ArtCheck key="c" />];

function HowItWorks({ t }: { t: Words }) {
  return (
    <section className="landing-section" aria-labelledby="how-answer-h">
      <SectionHead eyebrow={t.howEyebrow} title={t.howTitle} id="how-answer-h" />
      <ol className="flow">
        {t.steps.map(([title, text], i) => (
          <li key={title} className="flow-step">
            <div className="flow-art">{STEP_ART[i]}<span className="flow-no">{i + 1}</span></div>
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Features({ t, lang }: { t: Words; lang: Lang }) {
  const [grs, setGrs] = useState<Gr[] | null>(null);
  useEffect(() => {
    let stale = false;
    request<{ grs?: Gr[] }>("/api/grs?limit=4").then((d) => { if (!stale) setGrs(d.grs ?? []); }, () => { if (!stale) setGrs([]); });
    return () => { stale = true; };
  }, []);
  return (
    <section className="landing-section" aria-labelledby="more-h">
      <SectionHead eyebrow={t.moreEyebrow} title={t.moreTitle} id="more-h" />
      <div className="feature-grid">
        <article className="panel feature">
          <ArtWhatsApp />
          <h3>{t.alertsTitle}</h3>
          <p>{t.alertsText}</p>
          <Link className="btn btn-primary" to="/alerts"><Icon name="bell" />{t.alertsBtn}</Link>
        </article>
        <article className="panel feature">
          <ArtTranslate />
          <h3>{t.trTitle}</h3>
          <p>{t.trText}</p>
          <Link className="btn" to="/translate"><Icon name="translate" />{t.trBtn}</Link>
        </article>
        <article className="panel feature feature-live">
          <div className="live-head"><span className="live-dot" />{t.recent}</div>
          <ul className="live-list">
            {grs === null ? Array.from({ length: 4 }, (_, i) => <li key={i}><div className="skeleton" /><div className="skeleton" style={{ width: "50%", marginTop: 6 }} /></li>)
              : grs.length ? grs.map((g) => {
                const title = lang === "mr" && g.title_mr ? g.title_mr : g.title;
                return (
                  <li key={g.code}>
                    <Link to={`/latest?q=${g.code}`} className="live-title" lang={title === g.title_mr ? "mr" : "en"}>{title}</Link>
                    <span className="tiny">{lang === "mr" ? deptNameMr(g.department) : deptName(g.department)} · {grDate(g.date)}</span>
                  </li>
                );
              })
              : <li className="small">{t.recentEmpty}</li>}
          </ul>
          <Link className="btn" to="/latest"><Icon name="list" />{t.recentAll}</Link>
        </article>
      </div>
    </section>
  );
}

function FinalCall({ t }: { t: Words }) {
  return (
    <section className="final-call" aria-labelledby="final-h">
      <div>
        <h2 id="final-h">{t.finalTitle}</h2>
        <p>{t.finalText}</p>
      </div>
      <div className="row-wrap gap-8">
        <Link className="btn btn-lg btn-light" to="/sign-in?next=/"><Icon name="login" />{t.signIn}</Link>
        <Link className="btn btn-lg btn-ghost-light" to="/alerts"><Icon name="bell" />{t.getAlerts}</Link>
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
