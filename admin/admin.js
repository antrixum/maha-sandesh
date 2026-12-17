/* MahaSandesh admin console (redesign): Subscribers, subscriber detail, GRs, System health.
   Vanilla JS, hash routes. Every request goes through apiUrl() so the console also works
   when hosted apart from the API (admin-config.js). */
(function () {
  "use strict";

  const API_BASE = String(window.__API_BASE__ || "").trim().replace(/\/+$/, "");
  const apiUrl = (p) => (API_BASE && typeof p === "string" && p.startsWith("/") ? API_BASE + p : p);
  const PORTAL_URL = String(window.__PORTAL_URL__ || "").trim();
  if (PORTAL_URL) document.querySelectorAll('a[href="/"]').forEach((a) => a.setAttribute("href", PORTAL_URL));

  const SESSION_KEY = "mahasandesh_admin_session";
  const OLD_SESSION_KEYS = ["mahagrinfo_admin_session", "mahasanket_admin_session"];

  // ------------------------------------------------------------------ icons
  const ICONS = {
    msg: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5",
    users: "M9 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM2 21c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 4.5a4 4 0 0 1 0 7M18 15.5c2.4.6 4 2.4 4 5.5",
    user: "M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
    file: "M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6",
    activity: "M3 12h4l3-8 4 16 3-8h4",
    external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
    logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
    login: "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3",
    lock: "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4",
    shield: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9c-4.6-.7-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5",
    database: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3s-8-1.3-8-3s3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
    phone: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2",
    alert: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v6M12 16.5v.5",
    clock: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v5l3 2",
    refresh: "M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4",
    search: "M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM21 21l-5-5",
    download: "M12 4v11M7 10l5 5 5-5M5 20h14",
    star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3l-5.5 2.9 1-6.2L3 9.6l6.2-.9z",
    chart: "M4 20V10M10 20V4M16 20v-7M2 20h20",
    scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 10h8M8 14h5",
    translate: "M4 5h8M8 3v2M10 5c-.7 3.5-3 6.3-6 8M6 9c1 1.8 2.6 3.2 4.5 4M13 21l4-9 4 9M14.5 18h5",
    globe: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z",
    bell: "M6 9a6 6 0 0 1 12 0c0 6 3 8 3 8H3s3-2 3-8M10 21h4",
    pin: "M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12zM12 6.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z",
    check: "M5 12l5 5L20 7",
    pause: "M8 5v14M16 5v14",
    play: "M7 4l13 8-13 8z",
    back: "M19 12H5M11 18l-6-6 6-6",
    empty: "M4 7h16v13H4zM4 7l2-4h12l2 4M9 12h6",
    building: "M4 21V4h11v17M15 9h5v12M2 21h20M8 8h3M8 12h3M8 16h3",
  };
  function icon(name, size = 16) {
    return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name] || ""}"></path></svg>`;
  }
  function hydrateIcons(root) {
    (root || document).querySelectorAll("i[data-icon]").forEach((el) => {
      const tmp = document.createElement("span");
      tmp.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 16);
      el.replaceWith(tmp.firstChild);
    });
  }

  // ------------------------------------------------------------------ reference data (same as web/app.js)
  const ROLE_NAMES = {
    CITIZEN_PUBLIC: "Citizen or farmer",
    BUREAUCRACY_OFFICIALS: "Government official",
    CONSULTANTS_ADVISORY: "Consultant or adviser",
    STUDENTS_EDUCATION: "Student or teacher",
    COMMERCIAL_VENDOR: "Contractor or business",
    BANKING_FINANCE: "Banking and finance",
    POLITICAL_LEADERSHIP: "Political leadership (old role)",
    ALL_RESOLUTIONS: "Every GR",
    CUSTOM: "Custom selection",
  };
  const PROFILE_FILTERS = ["CITIZEN_PUBLIC", "BUREAUCRACY_OFFICIALS", "CONSULTANTS_ADVISORY", "STUDENTS_EDUCATION", "COMMERCIAL_VENDOR", "BANKING_FINANCE", "CUSTOM"];
  const TOPIC_NAMES = {
    WELFARE_AND_SUBSIDY: "Welfare and subsidies",
    FUND_SANCTION_AND_BUDGET: "Funds and budgets",
    INFRASTRUCTURE_PROJECT: "Infrastructure projects",
    RECRUITMENT_AND_VACANCY: "Recruitment",
    TRANSFER_AND_POSTING: "Transfers and postings",
    SERVICE_RULES_AND_CADRE: "Service rules",
    TENDER_AND_PROCUREMENT: "Tenders",
    POLICY_AND_REGULATION: "Policy and regulation",
    COMMITTEE_AND_INQUIRY: "Committees and inquiries",
    BANKING_AND_FINANCE: "Banking and finance",
    GENERAL_ADMINISTRATIVE: "General administration",
  };
  const TOPIC_COUNT = Object.keys(TOPIC_NAMES).length;
  const DEPT_NAMES = {
    1: "Agriculture, Dairy Development, Animal Husbandry and Fisheries", 2: "Co-operation, Textiles and Marketing",
    3: "Skill Development and Entrepreneurship", 4: "Environment", 5: "Finance", 6: "Food, Civil Supplies and Consumer Protection",
    7: "General Administration", 8: "Higher and Technical Education", 9: "Housing", 10: "Industries, Energy and Labour",
    11: "Electronics, Information Technology and Artificial Intelligence", 12: "Law and Judiciary", 13: "Medical Education and Drugs",
    14: "Minorities Development", 15: "Parliamentary Affairs", 16: "Planning", 17: "Public Health", 18: "Public Works",
    19: "Revenue and Forest", 20: "Rural Development", 21: "School Education and Sports", 22: "Social Justice and Special Assistance",
    23: "Tourism and Cultural Affairs", 24: "Tribal Development", 25: "Urban Development", 26: "Soil and Water Conservation",
    27: "Water Resources", 28: "Water Supply and Sanitation", 29: "Home", 30: "Women and Child Development", 33: "Marathi Language",
    34: "Other Backward Bahujan Welfare", 35: "Persons with Disabilities Welfare", 36: "Textiles", 37: "Protocol",
    38: "Information and Public Relations", 39: "Transport", 40: "Forest", 41: "Relief and Rehabilitation", 42: "Sports",
    43: "Cultural Affairs", 45: "Animal Husbandry, Dairy Development and Fisheries", 46: "Agriculture", 47: "Co-operation",
    48: "Revenue", 49: "School Education", 50: "Tourism", 51: "Medical Education", 52: "Industries and Mining", 53: "Energy",
    54: "Labour", 55: "Food and Drug Administration", 56: "Marketing",
  };
  const deptName = (code) => DEPT_NAMES[code] || (code == null ? "Department not identified" : `Department ${code}`);
  const DIVISIONS = {
    Konkan: ["Mumbai City", "Mumbai Suburban", "Thane", "Palghar", "Raigad", "Ratnagiri", "Sindhudurg"],
    Pune: ["Pune", "Satara", "Sangli", "Kolhapur", "Solapur"],
    Nashik: ["Nashik", "Ahmednagar", "Ahilyanagar", "Dhule", "Nandurbar", "Jalgaon"],
    "Chhatrapati Sambhajinagar": ["Chhatrapati Sambhajinagar", "Jalna", "Beed", "Dharashiv", "Latur", "Nanded", "Parbhani", "Hingoli"],
    Amravati: ["Amravati", "Akola", "Washim", "Buldhana", "Yavatmal"],
    Nagpur: ["Nagpur", "Wardha", "Bhandara", "Gondia", "Chandrapur", "Gadchiroli"],
  };
  const DIVISION_OF = {};
  Object.entries(DIVISIONS).forEach(([div, list]) => list.forEach((d) => { DIVISION_OF[d] = div; }));
  const ALL_DEPTS_THRESHOLD = 45; // the worker treats 45+ chosen departments as "all"

  // ------------------------------------------------------------------ helpers
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const digits10 = (v) => String(v || "").replace(/\D/g, "").slice(-10);
  const maskPhone = (p10) => (p10.length === 10 ? `${p10.slice(0, 2)}XXX XX${p10.slice(-3)}` : p10);
  const fullPhone = (p10) => (p10.length === 10 ? `+91 ${p10.slice(0, 5)} ${p10.slice(5)}` : p10);
  const plural = (n, one, many) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many || one + "s"}`;
  const IST = "Asia/Kolkata";
  function fmtDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST });
  }
  function fmtDateTime(iso, withYear) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d)) return "";
    const day = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: IST });
    return `${day}, ${fmtTime(d)}`;
  }
  function fmtTime(d) {
    return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: IST }).toLowerCase();
  }
  function fmtDuration(seconds) {
    const s = Math.max(0, Math.round(seconds || 0));
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d) return `${plural(d, "day")} ${plural(h, "hour")}`;
    if (h) return `${plural(h, "hour")} ${plural(m, "minute")}`;
    return plural(Math.max(m, 1), "minute");
  }
  function listText(items) {
    if (items.length <= 1) return items.join("");
    return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  }
  // ref_id = YYYYMMDDhhmmss + 4 digits, in India time.
  function grPublished(code, ddmmyyyy) {
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(code || ""));
    if (m) {
      const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+05:30`);
      if (!isNaN(d)) return { date: d, text: fmtDateTime(d.toISOString()) };
    }
    const g = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(ddmmyyyy || ""));
    if (g) {
      const d = new Date(`${g[3]}-${g[2]}-${g[1]}T00:00:00+05:30`);
      return { date: d, text: fmtDate(d.toISOString()) };
    }
    return { date: null, text: String(ddmmyyyy || "") };
  }

  let toastTimer = null;
  function toast(text) {
    const t = $("toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
  }
  function busy(btn, on) {
    if (!btn) return;
    btn.disabled = on;
    btn.setAttribute("aria-busy", on ? "true" : "false");
  }
  function skeleton(label) {
    return `<div class="skeleton" role="status" aria-live="polite"><span class="small muted">${esc(label)}</span>${[90, 70, 85, 60, 75]
      .map((w) => `<div class="skeleton-row"><span style="width:${w}%"></span><span style="width:80%"></span><span style="width:80%"></span></div>`).join("")}</div>`;
  }
  function errorState(title, text, retryId) {
    return `<div class="state" role="alert"><span class="state-tile bad">${icon("alert", 20)}</span><span class="state-title">${esc(title)}</span>
      <span class="muted">${esc(text)}</span><div class="row-wrap gap-8"><button type="button" class="btn btn-primary" id="${retryId}">Try again</button>
      <a class="btn" href="#/health">System health</a></div></div>`;
  }
  function emptyState(title, text, buttonId, buttonLabel) {
    return `<div class="state"><span class="state-tile">${icon("empty", 20)}</span><span class="state-title">${esc(title)}</span>
      <span class="muted">${esc(text)}</span>${buttonId ? `<button type="button" class="btn" id="${buttonId}">${esc(buttonLabel)}</button>` : ""}</div>`;
  }
  function kpiHtml(k) {
    return `<div class="kpi"><div class="kpi-label">${esc(k.label)}<span class="kpi-tile">${icon(k.icon, 16)}</span></div>
      <div class="kpi-value${k.text ? " text" : ""}">${esc(k.value)}</div><div class="kpi-note">${esc(k.note || "")}</div></div>`;
  }
  function barsHtml(rows, emptyText) {
    if (!rows.length) return `<p class="small muted">${esc(emptyText)}</p>`;
    const max = Math.max(...rows.map((r) => r.n), 1);
    return rows.map((r) => `<div class="bar-row"><span>${esc(r.name)}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(1, Math.round((r.n / max) * 100))}%"></div></div><span class="bar-n">${esc(r.label ?? r.n)}</span></div>`).join("");
  }

  // ------------------------------------------------------------------ session + API
  const state = {
    session: null,
    users: null, usersAt: null, usersLoading: null, usersError: null,
    subsFilter: { q: "", status: "All", profile: "", division: "" },
    grs: null, grsDays: null, grsAt: null, grsLoading: null, grsError: null,
    grsFilter: { q: "", dept: "", limit: 100 },
    wa: null, waError: null,
    health: null, healthLoading: false,
    userView: { showPhone: false, confirming: false },
  };

  function loadSession() {
    for (const key of [SESSION_KEY, ...OLD_SESSION_KEYS]) {
      try {
        const parsed = JSON.parse(localStorage.getItem(key) || "null");
        if (parsed && parsed.token) {
          if (key !== SESSION_KEY) {
            localStorage.setItem(SESSION_KEY, JSON.stringify(parsed));
            localStorage.removeItem(key);
          }
          return parsed;
        }
      } catch {}
    }
    return null;
  }

  class SessionExpired extends Error {}

  async function api(path, options = {}) {
    const res = await fetch(apiUrl(path), {
      ...options,
      cache: "no-store",
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        Authorization: `Bearer ${state.session?.token || ""}`,
        ...(options.headers || {}),
      },
    });
    if (res.status === 401 || res.status === 403) {
      signOut("Your admin session has ended. Please sign in again.");
      throw new SessionExpired("session expired");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `The server answered ${res.status}.`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function signOut(message) {
    state.session = null;
    state.users = state.grs = state.health = state.wa = null;
    localStorage.removeItem(SESSION_KEY);
    OLD_SESSION_KEYS.forEach((k) => localStorage.removeItem(k));
    stopWaPoll();
    const err = $("login-error");
    err.textContent = message || "";
    err.hidden = !message;
    route();
  }

  // ------------------------------------------------------------------ routing
  const VIEWS = ["login", "subscribers", "user", "grs", "health"];
  function showView(name) {
    VIEWS.forEach((v) => { $(`view-${v}`).hidden = v !== name; });
    $("console").hidden = name === "login";
    const nav = name === "user" ? "subscribers" : name;
    document.querySelectorAll("[data-nav]").forEach((a) => {
      if (a.dataset.nav === nav) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }

  function route() {
    const hash = location.hash.replace(/^#\/?/, "");
    const [page, arg] = hash.split("/");
    if (!state.session) {
      showView("login");
      document.title = "Sign in · MahaSandesh admin";
      setTimeout(() => $("login-user").focus(), 0);
      return;
    }
    if (state.wa === null && !waTimer) pollWa();
    renderWa();
    if (page === "subscribers" && arg) {
      showView("user");
      document.title = "Subscriber · MahaSandesh admin";
      state.userView = { showPhone: false, confirming: false, phone: digits10(decodeURIComponent(arg)) };
      renderUser();
      ensureUsers();
    } else if (page === "grs") {
      showView("grs");
      document.title = "GRs · MahaSandesh admin";
      renderGrs();
      ensureGrs();
      ensureUsers();
    } else if (page === "health") {
      showView("health");
      document.title = "System health · MahaSandesh admin";
      renderHealth();
      if (!state.health || Date.now() - state.health.at > 60000) loadHealth();
    } else {
      if (page !== "subscribers") history.replaceState(null, "", "#/subscribers");
      showView("subscribers");
      document.title = "Subscribers · MahaSandesh admin";
      renderSubscribers();
      renderWa();
      ensureUsers();
    }
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------------ login
  async function handleLogin(e) {
    e.preventDefault();
    const username = $("login-user").value.trim();
    const password = $("login-pass").value;
    const err = $("login-error");
    if (!username || !password) {
      err.textContent = "Enter the username and password.";
      err.hidden = false;
      return;
    }
    busy($("login-btn"), true);
    err.hidden = true;
    try {
      const res = await fetch(apiUrl("/api/admin/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) throw new Error(data.error || "Sign-in failed.");
      state.session = { token: data.token, admin: data.admin || null };
      localStorage.setItem(SESSION_KEY, JSON.stringify(state.session));
      $("login-pass").value = "";
      if (!location.hash || location.hash === "#/" || location.hash === "#") location.hash = "#/subscribers";
      route();
    } catch (ex) {
      err.textContent = ex.message === "Failed to fetch" ? "The server could not be reached." : ex.message;
      err.hidden = false;
    } finally {
      busy($("login-btn"), false);
    }
  }

  // ------------------------------------------------------------------ WhatsApp sender
  const WA_FAST_MS = 5000;
  const WA_SLOW_MS = 60000;
  let waTimer = null;
  let waInFlight = false;

  const WA_VIEW = {
    ready: { pill: "Linked", tone: "ok" },
    awaiting_scan: { pill: "Not linked", tone: "bad", text: "No GR alerts or sign-in codes can go out until a phone is linked. Scan the code with the sender phone." },
    initialising: { pill: "Starting", tone: "neutral", text: "WhatsApp is starting. If it needs to be linked, the code appears here within a minute." },
    logged_out: { pill: "Logged out", tone: "bad", text: "The phone unlinked this device. A new link code is being prepared." },
    failed: { pill: "Failed", tone: "bad", text: "WhatsApp could not start after several attempts. Check the worker logs (docker logs on the worker container)." },
  };

  // Twilio sends GR alerts by default; sign-in codes stay on the linked phone until
  // they have a Twilio template. Returns the card's pill, tone and text, plus the
  // banner shown on every page when something can't go out.
  const SENDER_DOWN = ["awaiting_scan", "logged_out", "failed"];
  const e164 = (v) => (v ? `+${String(v).replace(/\D/g, "")}` : "");
  function senderView(wa) {
    const codes = wa.codes || { provider: "webjs", state: wa.state, linkedNumber: wa.linkedNumber };
    if (wa.provider !== "twilio") {
      const view = WA_VIEW[wa.state] || WA_VIEW.initialising;
      const banner = SENDER_DOWN.includes(wa.state)
        ? { title: "The WhatsApp sender is not linked.", text: "No GR alerts or sign-in codes can go out until it is.", link: true } : null;
      const from = wa.linkedNumber ? ` from ${e164(wa.linkedNumber)}` : "";
      return wa.state === "ready"
        ? { ...view, text: `Alerts and sign-in codes are sent${from} by the linked phone.`, banner }
        : { ...view, banner };
    }
    if (wa.state === "failed") {
      return { pill: "Twilio failed", tone: "bad", text: "Twilio rejected the worker's credentials. Check the TWILIO_ settings in the worker's env file.",
        banner: { title: "Twilio rejected the worker's credentials.", text: "No GR alerts can go out.", link: false } };
    }
    if (wa.state !== "ready") {
      return { pill: "Starting", tone: "neutral", text: "The worker has not confirmed its Twilio account yet. It tries again at each check for new GRs.", banner: null };
    }
    const alerts = `GR alerts are sent through Twilio from ${e164(wa.linkedNumber)}.`;
    if (codes.provider === "twilio") return { pill: "Working", tone: "ok", text: `${alerts} Sign-in codes too.`, banner: null };
    if (codes.state === "ready") {
      return { pill: "Working", tone: "ok", text: `${alerts} Sign-in codes are sent by the linked phone${codes.linkedNumber ? ` (${e164(codes.linkedNumber)})` : ""}.`, banner: null };
    }
    const down = SENDER_DOWN.includes(codes.state);
    return { pill: down ? "Codes not working" : "Codes starting", tone: "warn",
      text: `${alerts} Sign-in codes still use a linked phone, and ${down ? "none is linked, so nobody can sign up or sign in" : "it is starting"}.`,
      banner: down ? { title: "Sign-in codes can't be sent.", text: "GR alerts still go out, but nobody can sign up or sign in until a phone is linked.", link: true } : null };
  }

  async function pollWa() {
    if (!state.session || waInFlight) return;
    waInFlight = true;
    let next = WA_FAST_MS;
    try {
      const data = await api("/api/admin/whatsapp");
      state.wa = data;
      state.waError = null;
      state.wa.checkedAt = new Date();
      if (data.state === "ready" && (!data.codes || data.codes.state === "ready")) next = WA_SLOW_MS;
    } catch (ex) {
      if (ex instanceof SessionExpired) { waInFlight = false; return; }
      state.waError = ex.message === "Failed to fetch" ? "The server could not be reached." : ex.message;
      next = WA_SLOW_MS / 2;
    } finally {
      waInFlight = false;
    }
    renderWa();
    schedWa(next);
  }
  function schedWa(delay) {
    clearTimeout(waTimer);
    waTimer = null;
    if (!state.session || document.hidden) return;
    waTimer = setTimeout(pollWa, delay);
  }
  function stopWaPoll() {
    clearTimeout(waTimer);
    waTimer = null;
    $("wa-qr").removeAttribute("src");
  }

  function renderWa() {
    const wa = state.wa;
    const sender = wa ? senderView(wa) : null;
    const banner = sender?.banner;
    $("sender-banner").hidden = !banner;
    if (banner) {
      $("sender-banner-title").textContent = banner.title;
      $("sender-banner-text").textContent = banner.text;
    }
    // The sender card is on the Subscribers page, so the banner's link is not needed there.
    $("sender-banner-link").hidden = !banner?.link || location.hash === "#/subscribers";

    const pill = $("wa-pill"), text = $("wa-text"), tile = $("wa-tile"), qr = $("wa-qr");
    let view;
    if (state.waError) view = { pill: "Unknown", tone: "warn", text: state.waError };
    else if (!wa) view = { pill: "Checking", tone: "neutral", text: "Checking the sender…" };
    else view = sender;
    pill.textContent = view.pill;
    pill.className = `chip chip-${view.tone}`;
    tile.className = `wa-tile tile-${view.tone}`;
    text.textContent = view.text;
    const showQr = Boolean(wa && !state.waError && wa.qrSvg);
    if (showQr) {
      // As an <img> data URL, so the SVG cannot run anything in this page.
      qr.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(wa.qrSvg);
    } else {
      qr.removeAttribute("src");
    }
    qr.hidden = !showQr;
    $("wa-steps").hidden = !showQr;
    const meta = $("wa-meta");
    if (showQr && wa.qrIssuedAt) meta.textContent = `Code issued ${new Date(wa.qrIssuedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: IST })}`;
    else meta.textContent = wa && wa.checkedAt ? `Checked ${fmtTime(wa.checkedAt)}` : "";
  }

  // ------------------------------------------------------------------ subscribers data
  function normalizeUser(u) {
    const p10 = digits10(u.phone);
    const name = (u.full_name || [u.first_name, u.last_name].filter(Boolean).join(" ")).trim();
    const presets = Array.isArray(u.selected_presets) && u.selected_presets.length ? u.selected_presets : [u.role_preset || "CUSTOM"];
    const depts = Array.isArray(u.preferred_departments) ? u.preferred_departments.map(Number).filter(Number.isFinite) : [];
    let legacyDepts = [];
    if (!u.role_preset) {
      if (typeof u.interests === "string" && /^\d{1,2}(\|\d{1,2})*\|?$/.test(u.interests.trim())) {
        legacyDepts = u.interests.split("|").map(Number).filter(Boolean);
      } else if (u.department_name != null) legacyDepts = [Number(u.department_name)];
    }
    const deptIntents = u.department_intents && typeof u.department_intents === "object" ? u.department_intents : {};
    const districts = Array.isArray(u.preferred_districts) ? u.preferred_districts : [];
    const divisions = Array.isArray(u.preferred_divisions) ? u.preferred_divisions : [];
    const followsAll = u.role_preset === "ALL_RESOLUTIONS" || (!legacyDepts.length && (depts.length === 0 || depts.length >= ALL_DEPTS_THRESHOLD));
    return {
      raw: u,
      p10,
      name: name || "No name given",
      hasName: Boolean(name),
      presets,
      roleText: presets.map((r) => ROLE_NAMES[r] || r).join(", "),
      active: u.is_active !== false,
      pro: Number(u.pro_sub) === 1,
      depts: legacyDepts.length ? legacyDepts : depts,
      followsAll,
      deptIntents,
      intents: Array.isArray(u.preferred_intents) ? u.preferred_intents : [],
      districts,
      divisions,
      divisionSet: new Set([...divisions, ...districts.map((d) => DIVISION_OF[d]).filter(Boolean)]),
      skipAmendments: u.exclude_amendments !== false,
      createdAt: u.created_at || null,
      updatedAt: u.updated_at || null,
      consentAt: u.messaging_consent_at || null,
    };
  }

  function ensureUsers(force) {
    if (!state.session) return Promise.resolve();
    if (state.usersLoading) return state.usersLoading;
    if (state.users && !force) return Promise.resolve();
    state.usersError = null;
    if (force) renderAfterUsers();
    state.usersLoading = api("/api/admin/users")
      .then((data) => {
        state.users = (data.users || []).map(normalizeUser);
        state.usersAt = new Date();
      })
      .catch((ex) => {
        if (ex instanceof SessionExpired) return;
        state.usersError = ex.message === "Failed to fetch" ? "The server could not be reached." : ex.message;
      })
      .finally(() => {
        state.usersLoading = null;
        renderAfterUsers();
      });
    return state.usersLoading;
  }
  function renderAfterUsers() {
    if (!$("view-subscribers").hidden) renderSubscribers();
    if (!$("view-user").hidden) renderUser();
    if (!$("view-grs").hidden) renderGrs();
  }

  function districtText(u) {
    if (u.districts.length) return u.districts.length > 2 ? `${u.districts.slice(0, 2).join(", ")} +${u.districts.length - 2}` : u.districts.join(", ");
    if (u.divisions.length) return `${u.divisions.join(", ")} division${u.divisions.length > 1 ? "s" : ""}`;
    return "All districts";
  }
  function deptText(u) {
    const custom = Object.keys(u.deptIntents).length ? " · custom actions" : "";
    if (u.followsAll) return "All" + custom;
    return String(u.depts.length) + custom;
  }

  function filteredUsers() {
    const f = state.subsFilter;
    const q = f.q.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, "");
    return (state.users || []).filter((u) => {
      if (f.status === "Active" && !u.active) return false;
      if (f.status === "Paused" && u.active) return false;
      if (f.status === "Pro" && !u.pro) return false;
      if (f.profile && !u.presets.includes(f.profile)) return false;
      if (f.division && !u.divisionSet.has(f.division)) return false;
      if (q && !(u.name.toLowerCase().includes(q) || (qDigits && u.p10.includes(qDigits)))) return false;
      return true;
    });
  }

  // ------------------------------------------------------------------ subscribers view
  function renderSubscribers() {
    const users = state.users;
    $("subs-source").textContent = state.usersAt
      ? `Updated ${fmtDateTime(state.usersAt.toISOString(), true)}`
      : state.usersError ? "Could not load" : "Loading…";
    $("subs-updated").textContent = state.usersAt ? `Updated ${fmtTime(state.usersAt)}` : "";

    // KPIs
    if (users) {
      const active = users.filter((u) => u.active);
      const weekAgo = Date.now() - 7 * 86400000;
      const newThisWeek = users.filter((u) => u.createdAt && new Date(u.createdAt).getTime() >= weekAgo).length;
      const districts = new Set();
      users.forEach((u) => u.districts.forEach((d) => districts.add(d)));
      const statewide = users.filter((u) => !u.districts.length && !u.divisions.length).length;
      $("subs-kpis").innerHTML = [
        { label: "Subscribers", value: users.length.toLocaleString("en-IN"), note: `${newThisWeek} joined in the last 7 days`, icon: "users" },
        { label: "Receiving alerts", value: active.length.toLocaleString("en-IN"), note: `${users.length - active.length} paused`, icon: "bell" },
        { label: "Pro", value: users.filter((u) => u.pro).length.toLocaleString("en-IN"), note: "set here, not from the portal", icon: "star" },
        { label: "Districts chosen", value: districts.size.toLocaleString("en-IN"), note: `of 36 · ${statewide} ${statewide === 1 ? "follows" : "follow"} all districts`, icon: "pin" },
        { label: "Follow every department", value: users.filter((u) => u.followsAll).length.toLocaleString("en-IN"), note: "no department filter", icon: "building" },
      ].map(kpiHtml).join("");
    } else {
      $("subs-kpis").innerHTML = "";
    }

    // Status tabs
    const all = users || [];
    const counts = { All: all.length, Active: all.filter((u) => u.active).length, Paused: all.filter((u) => !u.active).length, Pro: all.filter((u) => u.pro).length };
    $("subs-status").innerHTML = Object.keys(counts).map((label) =>
      `<button type="button" data-status="${label}" aria-pressed="${state.subsFilter.status === label}">${label} <span class="count">${users ? counts[label] : ""}</span></button>`).join("");

    // Table
    const body = $("subs-body");
    const foot = $("subs-foot");
    if (!users && state.usersError) {
      body.innerHTML = errorState("Subscribers could not be loaded", `${state.usersError} Nothing was changed.`, "subs-retry");
      foot.textContent = "";
    } else if (!users) {
      body.innerHTML = skeleton("Loading subscribers…");
      foot.textContent = "";
    } else {
      const rows = filteredUsers();
      if (!rows.length) {
        const f = state.subsFilter;
        const bits = [];
        if (f.status !== "All") bits.push(f.status === "Pro" ? "on Pro" : f.status);
        if (f.division) bits.push(`in ${f.division} division`);
        if (f.profile) bits.push(`with the profile ${ROLE_NAMES[f.profile]}`);
        if (f.q) bits.push(`matching “${f.q}”`);
        body.innerHTML = all.length
          ? emptyState("No subscribers match", `Nobody is ${bits.join(" ") || "listed"}.`, "subs-clear", "Clear filters")
          : emptyState("No subscribers yet", "People who sign up on the portal appear here.");
      } else {
        body.innerHTML = `<div class="table-scroll"><table class="data subs-table"><thead><tr>
          <th scope="col">Name</th><th scope="col">Phone</th><th scope="col">Profile</th><th scope="col">Districts</th>
          <th scope="col">Departments</th><th scope="col">Status</th><th scope="col">Joined</th><th scope="col" class="right">Actions</th>
          </tr></thead><tbody>${rows.map((u) => `<tr>
            <td><a class="name" href="#/subscribers/${u.p10}">${esc(u.name)}</a>${u.pro ? `<span class="chip chip-navy chip-pro">${icon("star", 12)}Pro</span>` : ""}</td>
            <td class="num nowrap">${esc(maskPhone(u.p10))}</td>
            <td><span class="chip chip-neutral">${esc(u.roleText)}</span></td>
            <td>${esc(districtText(u))}</td>
            <td class="muted">${esc(deptText(u))}</td>
            <td>${u.active ? `<span class="chip chip-ok">${icon("check", 12)}Active</span>` : `<span class="chip chip-warn">${icon("pause", 12)}Paused</span>`}</td>
            <td class="muted num nowrap">${esc(fmtDate(u.createdAt))}</td>
            <td class="right nowrap"><button type="button" class="btn btn-xs" data-toggle="${u.p10}">${icon(u.active ? "pause" : "play", 14)}${u.active ? "Pause" : "Resume"}</button>
              <a class="btn btn-xs" href="#/subscribers/${u.p10}" aria-label="Open ${esc(u.name)}">Open</a></td>
          </tr>`).join("")}</tbody></table></div>`;
      }
      foot.textContent = `Showing ${rows.length} of ${all.length}`;
    }

    // Charts
    if (users) {
      const active = users.filter((u) => u.active);
      const deptCounts = {};
      active.filter((u) => !u.followsAll).forEach((u) => u.depts.forEach((d) => { deptCounts[d] = (deptCounts[d] || 0) + 1; }));
      const deptRows = Object.entries(deptCounts).map(([code, n]) => ({ name: deptName(Number(code)), n }))
        .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, 10);
      $("subs-depts").innerHTML = barsHtml(deptRows, "No active subscriber has narrowed their departments yet.");
      const roleCounts = {};
      active.forEach((u) => u.presets.forEach((r) => { roleCounts[r] = (roleCounts[r] || 0) + 1; }));
      const roleRows = Object.entries(roleCounts).map(([r, n]) => ({ name: ROLE_NAMES[r] || r, n })).sort((a, b) => b.n - a.n);
      $("subs-roles").innerHTML = barsHtml(roleRows, "No active subscribers.");
    } else {
      $("subs-depts").innerHTML = $("subs-roles").innerHTML = `<p class="small muted">${state.usersError ? "Not available." : "Loading…"}</p>`;
    }
  }

  function initSubscriberFilters() {
    $("subs-profile").innerHTML = `<option value="">All profiles</option>` + PROFILE_FILTERS.map((r) => `<option value="${r}">${esc(ROLE_NAMES[r])}</option>`).join("");
    $("subs-division").innerHTML = `<option value="">All divisions</option>` + Object.keys(DIVISIONS).map((d) => `<option>${esc(d)}</option>`).join("");
    $("subs-search").addEventListener("input", (e) => { state.subsFilter.q = e.target.value; renderSubscribers(); });
    $("subs-profile").addEventListener("change", (e) => { state.subsFilter.profile = e.target.value; renderSubscribers(); });
    $("subs-division").addEventListener("change", (e) => { state.subsFilter.division = e.target.value; renderSubscribers(); });
    $("subs-status").addEventListener("click", (e) => {
      const b = e.target.closest("[data-status]");
      if (!b) return;
      state.subsFilter.status = b.dataset.status;
      renderSubscribers();
    });
    $("subs-refresh").addEventListener("click", () => { state.users = null; ensureUsers(true); });
    $("subs-export").addEventListener("click", exportCsv);
    $("view-subscribers").addEventListener("click", (e) => {
      if (e.target.closest("#subs-retry")) { ensureUsers(true); return; }
      if (e.target.closest("#subs-clear")) {
        state.subsFilter = { q: "", status: "All", profile: "", division: "" };
        $("subs-search").value = ""; $("subs-profile").value = ""; $("subs-division").value = "";
        renderSubscribers();
        return;
      }
      const t = e.target.closest("[data-toggle]");
      if (t) {
        const u = (state.users || []).find((x) => x.p10 === t.dataset.toggle);
        if (u) setActive(u, !u.active, t);
      }
    });
    $("wa-refresh").addEventListener("click", () => { clearTimeout(waTimer); pollWa(); });
  }

  function exportCsv() {
    const rows = filteredUsers();
    if (!rows.length) { toast("Nothing to export with these filters."); return; }
    const cell = (v) => {
      let s = String(v ?? "");
      if (/^[=+\-@]/.test(s)) s = "'" + s; // keep spreadsheets from running it as a formula
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const head = ["Name", "Phone", "Profile", "Departments", "Topics", "Districts", "Divisions", "Skip corrigendums", "Status", "Pro", "Joined"];
    const lines = rows.map((u) => [
      u.hasName ? u.name : "", `+91${u.p10}`, u.roleText,
      u.followsAll ? "All" : u.depts.map(deptName).join("; "),
      u.intents.length ? u.intents.map((i) => TOPIC_NAMES[i] || i).join("; ") : "All",
      u.districts.join("; "), u.divisions.join("; "), u.skipAmendments ? "Yes" : "No",
      u.active ? "Active" : "Paused", u.pro ? "Yes" : "No", fmtDate(u.createdAt),
    ].map(cell).join(","));
    const blob = new Blob(["\ufeff" + [head.join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `mahasandesh-subscribers-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ------------------------------------------------------------------ subscriber actions
  async function setActive(u, active, btn) {
    busy(btn, true);
    try {
      await api(`/api/admin/users/${encodeURIComponent(u.p10)}/status`, { method: "PATCH", body: JSON.stringify({ is_active: active }) });
      u.active = active;
      u.raw.is_active = active;
      toast(active ? `Alerts resumed for ${u.name}.` : `Alerts paused for ${u.name}.`);
    } catch (ex) {
      if (!(ex instanceof SessionExpired)) toast(`Could not change the status: ${ex.message}`);
    } finally {
      busy(btn, false);
      renderAfterUsers();
    }
  }
  async function setPro(u, pro, input) {
    busy(input, true);
    try {
      await api(`/api/admin/users/${encodeURIComponent(u.p10)}/pro`, { method: "PATCH", body: JSON.stringify({ pro_sub: pro ? 1 : null }) });
      u.pro = pro;
      toast(pro ? `${u.name} now has Pro.` : `${u.name} is back on the free plan.`);
    } catch (ex) {
      if (!(ex instanceof SessionExpired)) toast(`Could not change the plan: ${ex.message}`);
    } finally {
      busy(input, false);
      renderUser();
    }
  }
  async function deleteUser(u, btn) {
    busy(btn, true);
    try {
      await api(`/api/admin/users/${encodeURIComponent(u.p10)}`, { method: "DELETE" });
      state.users = (state.users || []).filter((x) => x !== u);
      toast(`${u.name} was deleted.`);
      location.hash = "#/subscribers";
    } catch (ex) {
      busy(btn, false);
      if (!(ex instanceof SessionExpired)) toast(`Could not delete: ${ex.message}`);
    }
  }

  // ------------------------------------------------------------------ subscriber detail
  function renderUser() {
    const body = $("user-body");
    const v = state.userView;
    if (!state.users) {
      body.innerHTML = state.usersError
        ? `<section class="card flush">${errorState("This subscriber could not be loaded", state.usersError, "user-retry")}</section>`
        : `<section class="card flush">${skeleton("Loading…")}</section>`;
      return;
    }
    const u = state.users.find((x) => x.p10 === v.phone);
    if (!u) {
      body.innerHTML = `<section class="card flush">${emptyState("Subscriber not found", "Nobody with this number is in the subscriber table. They may have deleted their profile.", null)}</section>`;
      return;
    }
    document.title = `${u.name} · MahaSandesh admin`;

    const topics = u.intents.length ? u.intents.map((i) => TOPIC_NAMES[i] || i).join(", ") : "All topics";
    let places;
    if (u.districts.length) {
      const byDiv = {};
      u.districts.forEach((d) => { const div = DIVISION_OF[d] || "Other"; (byDiv[div] = byDiv[div] || []).push(d); });
      places = Object.entries(byDiv).map(([div, ds]) => `${ds.join(", ")} (${div}${div === "Other" ? "" : " division"})`).join("; ") + ", plus statewide GRs";
    } else if (u.divisions.length) {
      places = `${u.divisions.join(", ")} division${u.divisions.length > 1 ? "s" : ""}, plus statewide GRs`;
    } else {
      places = "All districts";
    }
    const deptRows = u.followsAll
      ? `<tr><td colspan="2">All departments${Object.keys(u.deptIntents).length ? ", some narrowed below" : ""}</td></tr>`
      : "";
    const listed = u.followsAll ? Object.keys(u.deptIntents).map(Number) : u.depts;
    const deptTable = listed.map((code) => {
      const narrowed = u.deptIntents[code] || u.deptIntents[String(code)];
      const actions = Array.isArray(narrowed) && narrowed.length
        ? `${esc(narrowed.map((i) => TOPIC_NAMES[i] || i).join(", "))} <span class="muted">(${narrowed.length} of ${TOPIC_COUNT})</span>`
        : u.intents.length ? `Same as topics` : "All action types";
      return `<tr><td class="gr-title">${esc(deptName(code))}</td><td>${actions}</td></tr>`;
    }).join("");

    body.innerHTML = `
      <div class="user-head">
        <div>
          <div class="row-wrap gap-12"><h1>${esc(u.name)}</h1>
            ${u.active ? `<span class="chip chip-ok">Active</span>` : `<span class="chip chip-warn">Paused</span>`}
            ${u.pro ? `<span class="chip chip-navy">Pro</span>` : ""}</div>
          <p class="muted"><span class="num">${esc(v.showPhone ? fullPhone(u.p10) : "+91 " + maskPhone(u.p10))}</span>
            <button type="button" class="btn btn-xs" id="user-phone-toggle">${v.showPhone ? "Hide number" : "Show full number"}</button>
            ${u.createdAt ? `<span>· Joined ${esc(fmtDate(u.createdAt))}</span>` : ""}</p>
        </div>
        <div class="row-wrap gap-8">
          <a class="btn btn-primary" href="https://wa.me/91${u.p10}" target="_blank" rel="noopener">${icon("msg", 16)}Open WhatsApp chat</a>
          <button type="button" class="btn" id="user-pause">${icon(u.active ? "pause" : "play", 16)}${u.active ? "Pause alerts" : "Resume alerts"}</button>
        </div>
      </div>
      <div class="user-cols">
        <div class="user-main">
          <section class="card" aria-labelledby="pref-h">
            <h2 id="pref-h">Alert choices</h2>
            <dl class="facts">
              <dt>Roles</dt><dd>${esc(u.roleText)}</dd>
              <dt>Topics</dt><dd>${esc(topics)}</dd>
              <dt>Districts</dt><dd>${esc(places)}</dd>
              <dt>Corrigendums</dt><dd>${u.skipAmendments ? "Skipped" : "Included"}</dd>
            </dl>
            <div class="inner-table"><table class="data"><thead><tr><th scope="col">Department</th><th scope="col">Action types</th></tr></thead>
              <tbody>${deptRows}${deptTable || (u.followsAll ? "" : `<tr><td colspan="2" class="muted">No departments chosen.</td></tr>`)}</tbody></table></div>
          </section>
        </div>
        <aside class="user-side">
          <section class="card" aria-labelledby="plan-h">
            <h2 id="plan-h">Plan</h2>
            <label class="plan-row"><span><span style="font-weight:500">Pro access</span><br><span class="small muted">Full translations, GR assistant, API</span></span>
              <input type="checkbox" role="switch" class="switch" id="user-pro" ${u.pro ? "checked" : ""}></label>
            <span class="tiny muted">Changes apply at once. The subscriber is not messaged.</span>
          </section>
          <section class="card small" aria-labelledby="acct-h">
            <h2 id="acct-h">Account</h2>
            <span><span class="muted">Sign-in:</span> code sent on WhatsApp</span>
            <span><span class="muted">Consent:</span> ${u.consentAt ? `given ${esc(fmtDateTime(u.consentAt, true))}, on the sign-up form` : "no time recorded (signed up before consent was stored)"}</span>
            ${u.updatedAt ? `<span><span class="muted">Last changed:</span> ${esc(fmtDateTime(u.updatedAt, true))}</span>` : ""}
          </section>
          <section class="card" aria-labelledby="danger-h">
            <h2 id="danger-h">Delete subscriber</h2>
            <span class="small muted">Removes the number, name and all choices. This cannot be undone.</span>
            ${v.confirming
              ? `<div class="confirm-box" role="alertdialog" aria-labelledby="cf-h"><span id="cf-h" style="font-weight:600">Delete ${esc(u.name)} for good?</span>
                  <div class="row-wrap gap-8"><button type="button" class="btn btn-danger" id="user-delete-yes">Delete</button><button type="button" class="btn" id="user-delete-no">Keep</button></div></div>`
              : `<button type="button" class="btn btn-danger-line" id="user-delete" style="align-self:flex-start">Delete subscriber…</button>`}
          </section>
        </aside>
      </div>`;
    if (v.confirming) $("user-delete-no").focus();
  }

  function initUserView() {
    $("view-user").addEventListener("click", (e) => {
      const v = state.userView;
      const u = (state.users || []).find((x) => x.p10 === v.phone);
      const id = e.target.closest("button")?.id;
      if (id === "user-retry") { ensureUsers(true); return; }
      if (!u || !id) return;
      if (id === "user-phone-toggle") { v.showPhone = !v.showPhone; renderUser(); }
      else if (id === "user-pause") setActive(u, !u.active, e.target.closest("button"));
      else if (id === "user-delete") { v.confirming = true; renderUser(); }
      else if (id === "user-delete-no") { v.confirming = false; renderUser(); $("user-delete")?.focus(); }
      else if (id === "user-delete-yes") deleteUser(u, e.target.closest("button"));
    });
    $("view-user").addEventListener("change", (e) => {
      if (e.target.id !== "user-pro") return;
      const u = (state.users || []).find((x) => x.p10 === state.userView.phone);
      if (u) setPro(u, e.target.checked, e.target);
    });
  }

  // ------------------------------------------------------------------ GRs
  function ensureGrs(force) {
    const days = Number($("grs-days").value) || 14;
    if (state.grsLoading) return state.grsLoading;
    if (state.grs && state.grsDays === days && !force) return Promise.resolve();
    state.grsError = null;
    state.grs = null;
    renderGrs();
    state.grsLoading = api(`/api/admin/grs?days=${days}`)
      .then((data) => {
        state.grs = (data.grs || []).map((g) => ({ ...g, published: grPublished(g.code, g.date) }));
        state.grsDays = days;
        state.grsTable = data.table || null;
        state.grsAt = new Date();
      })
      .catch((ex) => {
        if (ex instanceof SessionExpired) return;
        state.grsError = ex.message === "Failed to fetch" ? "The server could not be reached." : ex.message;
      })
      .finally(() => {
        state.grsLoading = null;
        renderGrs();
        if (state.grsDays !== (Number($("grs-days").value) || 14)) ensureGrs();
      });
    return state.grsLoading;
  }

  function followersOf(deptCode) {
    if (!state.users) return null;
    let n = 0;
    state.users.forEach((u) => {
      if (u.active && (u.followsAll || u.depts.includes(deptCode))) n += 1;
    });
    return n;
  }

  function renderGrs() {
    const grs = state.grs;
    const days = Number($("grs-days").value) || 14;
    $("grs-source").textContent = `From gr.maharashtra.gov.in${state.grsTable ? ` · table ${state.grsTable}` : ""} · the worker checks on its schedule (see System health)`;
    $("grs-updated").textContent = state.grsAt ? `Updated ${fmtTime(state.grsAt)}` : "";

    // Department filter options, from what is in the list.
    const deptSel = $("grs-dept");
    const current = state.grsFilter.dept;
    const deptCounts = {};
    (grs || []).forEach((g) => { const k = String(g.department ?? ""); deptCounts[k] = (deptCounts[k] || 0) + 1; });
    deptSel.innerHTML = `<option value="">All departments</option>` + Object.keys(deptCounts)
      .sort((a, b) => deptName(a === "" ? null : Number(a)).localeCompare(deptName(b === "" ? null : Number(b))))
      .map((k) => `<option value="${esc(k)}">${esc(deptName(k === "" ? null : Number(k)))} (${deptCounts[k]})</option>`).join("");
    deptSel.value = current in deptCounts || current === "" ? current : "";

    // KPIs
    if (grs) {
      const now = Date.now();
      const todayIst = new Date(now + 330 * 60000).toISOString().slice(0, 10).replace(/-/g, "");
      const today = grs.filter((g) => String(g.code).startsWith(todayIst)).length;
      const week = grs.filter((g) => g.published.date && now - g.published.date.getTime() <= 7 * 86400000).length;
      const depts = Object.entries(deptCounts).sort((a, b) => b[1] - a[1]);
      const top = depts[0];
      let reach = null;
      if (state.users) reach = grs.filter((g) => (followersOf(g.department == null ? null : Number(g.department)) || 0) > 0).length;
      $("grs-kpis").innerHTML = [
        { label: `GRs, last ${days} days`, value: grs.length.toLocaleString("en-IN"), note: `${today} today · ${week} in the last 7 days`, icon: "file" },
        { label: "Departments publishing", value: String(depts.length), note: `in the last ${days} days`, icon: "building" },
        { label: "Busiest department", value: top ? deptName(top[0] === "" ? null : Number(top[0])) : "None", text: true, note: top ? plural(top[1], "GR") : "", icon: "chart" },
        { label: "From followed departments", value: reach == null ? "…" : reach.toLocaleString("en-IN"), note: "GRs from a department at least one active subscriber follows", icon: "users" },
      ].map(kpiHtml).join("");
    } else {
      $("grs-kpis").innerHTML = "";
    }

    const body = $("grs-body");
    const more = $("grs-more");
    if (!grs && state.grsError) {
      body.innerHTML = errorState("GRs could not be loaded", state.grsError, "grs-retry");
      $("grs-foot").textContent = "";
      more.hidden = true;
    } else if (!grs) {
      body.innerHTML = skeleton("Loading GRs…");
      $("grs-foot").textContent = "";
      more.hidden = true;
    } else {
      const f = state.grsFilter;
      const q = f.q.trim().toLowerCase();
      const rows = grs.filter((g) => {
        if (f.dept !== "" && String(g.department ?? "") !== f.dept) return false;
        if (q && !(String(g.code).includes(q) || String(g.title || "").toLowerCase().includes(q))) return false;
        return true;
      });
      const shown = rows.slice(0, f.limit);
      if (!rows.length) {
        body.innerHTML = grs.length
          ? emptyState("No GRs match", "Try another department or search.", "grs-clear", "Clear filters")
          : emptyState(`No GRs in the last ${days} days`, "The table is empty for this period. Older GRs are removed by the clean-up job.", null);
      } else {
        body.innerHTML = `<div class="table-scroll"><table class="data grs-table"><thead><tr>
          <th scope="col">Published</th><th scope="col">Department</th><th scope="col">Subject and GR number</th>
          <th scope="col" class="right">Active subscribers following the department</th></tr></thead><tbody>${shown.map((g) => {
            const n = followersOf(g.department == null ? null : Number(g.department));
            return `<tr><td class="muted num nowrap">${esc(g.published.text)}</td>
              <td><span class="chip chip-neutral" style="white-space:normal">${esc(deptName(g.department == null ? null : Number(g.department)))}</span></td>
              <td><div class="gr-title" lang="mr">${esc(g.title)}</div><div class="gr-meta num">GR ${esc(g.code)}${g.pdf ? ` · <a href="${esc(g.pdf)}" target="_blank" rel="noopener">PDF</a>` : ""}</div></td>
              <td class="right num">${n == null ? "…" : n}</td></tr>`;
          }).join("")}</tbody></table></div>`;
      }
      $("grs-foot").textContent = rows.length ? `Showing ${shown.length} of ${plural(rows.length, "GR")}${rows.length !== grs.length ? ` (${grs.length} in the last ${days} days)` : ` from the last ${days} days`}` : "";
      more.hidden = rows.length <= shown.length;
    }

    // By department
    if (grs) {
      const total = grs.length || 1;
      const rows = Object.entries(deptCounts).map(([k, n]) => ({ name: deptName(k === "" ? null : Number(k)), n, label: `${n} · ${Math.round((n / total) * 100)}%` }))
        .sort((a, b) => b.n - a.n);
      $("grs-depts").innerHTML = barsHtml(rows, "No GRs in this period.");
      $("grs-dept-note").textContent = `${plural(grs.length, "GR")} published in the last ${days} days, by the department that issued them.`;
    } else {
      $("grs-depts").innerHTML = `<p class="small muted">${state.grsError ? "Not available." : "Loading…"}</p>`;
      $("grs-dept-note").textContent = "";
    }
  }

  function initGrs() {
    $("grs-search").addEventListener("input", (e) => { state.grsFilter.q = e.target.value; state.grsFilter.limit = 100; renderGrs(); });
    $("grs-dept").addEventListener("change", (e) => { state.grsFilter.dept = e.target.value; state.grsFilter.limit = 100; renderGrs(); });
    $("grs-days").addEventListener("change", () => { state.grsFilter.limit = 100; ensureGrs(); });
    $("grs-refresh").addEventListener("click", () => ensureGrs(true));
    $("grs-more").addEventListener("click", () => { state.grsFilter.limit += 200; renderGrs(); });
    $("grs-scrape").addEventListener("click", (e) => startJob("scrape", e.currentTarget));
    $("view-grs").addEventListener("click", (e) => {
      if (e.target.closest("#grs-retry")) ensureGrs(true);
      if (e.target.closest("#grs-clear")) {
        state.grsFilter = { q: "", dept: "", limit: 100 };
        $("grs-search").value = "";
        renderGrs();
      }
    });
  }

  async function startJob(name, btn) {
    busy(btn, true);
    try {
      await api(`/api/admin/jobs/${name}`, { method: "POST" });
      toast(name === "scrape"
        ? "Checking for new GRs. This takes a few minutes; refresh the list afterwards."
        : "Clean-up started. It usually finishes within a minute.");
      if (!$("view-health").hidden) setTimeout(loadHealth, 3000);
    } catch (ex) {
      if (!(ex instanceof SessionExpired)) toast(ex.status === 409 ? "That job is already running." : `Could not start it: ${ex.message}`);
    } finally {
      busy(btn, false);
    }
  }

  // ------------------------------------------------------------------ System health
  async function loadHealth() {
    if (state.healthLoading) return;
    state.healthLoading = true;
    busy($("health-refresh"), true);
    renderHealth();
    try {
      const data = await api("/api/admin/health");
      state.health = { data, at: Date.now() };
      state.healthError = null;
    } catch (ex) {
      if (ex instanceof SessionExpired) return;
      state.healthError = ex.message === "Failed to fetch" ? "The API could not be reached." : ex.message;
    } finally {
      state.healthLoading = false;
      busy($("health-refresh"), false);
      renderHealth();
    }
  }

  // Cron in words, and the next run, for the two shapes the worker uses.
  const TZ_OFFSET_MIN = { UTC: 0, "Etc/UTC": 0, GMT: 0, "Asia/Kolkata": 330, "Asia/Calcutta": 330 };
  function describeCron(expr, timeZone) {
    const parts = String(expr || "").trim().split(/\s+/);
    const offset = TZ_OFFSET_MIN[timeZone];
    if (parts.length === 5 && /^\*\/(\d+)$/.test(parts[0]) && parts.slice(1).every((p) => p === "*")) {
      const n = Number(parts[0].slice(2));
      let next = null;
      if (offset != null) {
        const now = Date.now();
        const localMin = Math.floor((now + offset * 60000) / 60000);
        const nextLocal = (Math.floor(localMin / 60) * 60) + (Math.floor((localMin % 60) / n) + 1) * n;
        next = new Date((nextLocal - offset) * 60000);
      }
      return { words: `Every ${plural(n, "minute")}`, next };
    }
    if (parts.length === 5 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1]) && parts.slice(2).every((p) => p === "*")) {
      const m = Number(parts[0]), h = Number(parts[1]);
      if (offset == null) return { words: `Daily at ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} (${timeZone || "server time"})`, next: null };
      const now = Date.now();
      const local = new Date(now + offset * 60000);
      let runLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m);
      if (runLocal <= now + offset * 60000) runLocal += 86400000;
      const next = new Date(runLocal - offset * 60000);
      return { words: `Daily at ${fmtTime(next)}`, next };
    }
    return { words: `Cron ${expr}`, next: null };
  }

  function renderHealth() {
    const h = state.health?.data;
    $("health-checked").textContent = state.healthLoading && !h ? "Checking…"
      : state.health ? `Last check ${fmtDateTime(new Date(state.health.at).toISOString(), true)}${state.healthLoading ? " · checking again…" : ""}`
      : state.healthError ? "Could not check" : "";
    const summary = $("health-summary");
    if (!h) {
      summary.innerHTML = state.healthError ? `<p class="alert alert-bad" role="alert">${icon("alert", 18)}<span>${esc(state.healthError)}</span></p>` : "";
      $("health-services").innerHTML = state.healthError ? "" : `<p class="small muted">Checking each service…</p>`;
      $("health-jobs").innerHTML = state.healthError ? "" : skeleton("Loading jobs…");
      $("health-deploy").innerHTML = "";
      return;
    }

    const w = h.worker.ok ? h.worker.status : null;
    const tone = { Working: "ok", Down: "bad", Problem: "bad", Starting: "warn", Unknown: "warn" };
    const services = [];
    services.push({ name: "Website and API", what: "Public portal, sign-in, admin", icon: "globe", status: "Working",
      detail: `Up ${fmtDuration(h.api.uptime)}`, meta: h.api.version ? `Version ${h.api.version}` : "" });

    // GR checker (the worker's scrape job)
    let checker;
    if (!w) checker = { status: "Down", detail: h.worker.error || "The worker did not answer.", meta: "" };
    else {
      const last = w.jobs?.scrape?.last;
      const running = w.jobs?.scrape?.running;
      if (running) checker = { status: "Working", detail: "Checking the GR site now", meta: "" };
      else if (last && last.ok === false) checker = { status: "Problem", detail: `Last check failed at ${fmtTime(new Date(last.finishedAt || last.startedAt))}`, meta: last.error || "" };
      else if (last) checker = { status: "Working", detail: `Last check ${fmtTime(new Date(last.finishedAt || last.startedAt))}: ${last.summary || "done"}`, meta: "" };
      else checker = { status: "Working", detail: "No check since the worker started", meta: `Worker up ${fmtDuration(w.uptime)}` };
      checker.meta = checker.meta || `Table ${w.tables?.resolutions || "not set"}`;
    }
    services.push({ name: "GR checker", what: "Reads gr.maharashtra.gov.in", icon: "scan", ...checker });

    // WhatsApp sender
    let sender;
    if (!w) sender = { status: "Unknown", detail: "The worker did not answer, so its WhatsApp state is unknown.", meta: "" };
    else {
      const map = {
        ready: { status: "Working", detail: "Linked and sending" },
        awaiting_scan: { status: "Down", detail: "Not linked: waiting for a phone to scan the code" },
        logged_out: { status: "Down", detail: "The phone logged out of WhatsApp" },
        failed: { status: "Down", detail: "WhatsApp could not start" },
        initialising: { status: "Starting", detail: "WhatsApp is starting" },
      };
      sender = { ...(map[w.whatsapp] || { status: "Unknown", detail: String(w.whatsapp) }), meta: w.whatsapp === "ready" ? "Alerts and sign-in codes go out" : "No alerts or sign-in codes go out" };
      if (w.senders?.alerts.provider === "twilio") {
        const codes = w.senders.codes;
        const twilio = {
          ready: { status: "Working", detail: "GR alerts go out through Twilio" },
          failed: { status: "Down", detail: "Twilio rejected the credentials" },
        }[w.whatsapp] || { status: "Starting", detail: "Checking the Twilio account" };
        const codesDown = codes.provider === "webjs" && codes.state !== "ready";
        sender = { ...twilio, meta: codes.provider === "twilio" ? "Sign-in codes through Twilio too"
          : codesDown ? "Sign-in codes: no phone linked" : "Sign-in codes by the linked phone" };
        if (codesDown && twilio.status === "Working") {
          sender.status = "Problem";
          sender.detail = "GR alerts go out, but sign-in codes don't";
        }
      }
    }
    services.push({ name: "WhatsApp sender", what: "Sends alerts and sign-in codes", icon: "phone", ...sender });

    services.push({ name: "Translator", what: "GR to English", icon: "translate",
      status: h.translator.ok ? "Working" : "Down",
      detail: h.translator.ok ? `Answered in ${h.translator.ms} ms` : h.translator.error, meta: "" });

    services.push({ name: "Database", what: "Subscribers and GRs", icon: "database",
      status: h.database.ok ? "Working" : "Down",
      detail: h.database.ok ? `${plural(h.database.users, "subscriber")}, ${plural(h.database.grs, "GR")} stored` : h.database.error,
      meta: h.database.ok ? `Supabase · ${h.database.usersTable}, ${h.database.grTable}` : "" });

    $("health-services").innerHTML = services.map((s) => `<div class="svc${s.status === "Down" ? " down" : ""}">
      <div class="svc-top">${icon(s.icon, 20)}<span class="chip chip-${tone[s.status] || "neutral"}">${esc(s.status)}</span></div>
      <span class="svc-name">${esc(s.name)}</span><span class="tiny muted">${esc(s.what)}</span>
      <span class="svc-detail">${esc(s.detail || "")}</span><span class="tiny muted">${esc(s.meta || "")}</span></div>`).join("");

    const problems = services.filter((s) => s.status === "Down" || s.status === "Problem");
    if (problems.length) {
      const senderDown = problems.some((p) => p.name === "WhatsApp sender") && w?.senders?.codes.provider !== "twilio";
      summary.innerHTML = `<p class="alert alert-bad" role="status">${icon("alert", 18)}<span><strong>${plural(problems.length, "problem")} ${problems.length === 1 ? "needs" : "need"} you:</strong> ${esc(listText(problems.map((p) => `${p.name} (${(p.detail || "").replace(/\.$/, "")})`)))}.</span>${senderDown ? `<a href="#/subscribers">Link the sender</a>` : ""}</p>`;
    } else if (services.some((s) => s.status !== "Working")) {
      summary.innerHTML = `<p class="alert alert-warn" role="status">${icon("clock", 18)}<span>Nothing is down, but not every service could be confirmed. Check again in a minute.</span></p>`;
    } else {
      summary.innerHTML = `<p class="alert alert-ok" role="status">${icon("check", 18)}<span>Everything is working.</span></p>`;
    }

    // Jobs
    if (!w) {
      $("health-jobs").innerHTML = `<div class="state"><span class="muted">Job times come from the worker, which did not answer.</span></div>`;
    } else {
      const jobs = [
        { key: "scrape", name: "Check for new GRs", what: "Reads the GR site, stores new GRs, tags them and sends WhatsApp alerts to matching subscribers", job: w.jobs.scrape },
        { key: "cleanup", name: "Clean up old GRs", what: `Removes GRs older than ${plural(w.jobs.cleanup.retentionDays || 30, "day")}`, job: w.jobs.cleanup },
      ];
      $("health-jobs").innerHTML = `<div class="table-scroll"><table class="data" style="min-width:860px"><thead><tr><th scope="col">Job</th><th scope="col">Runs</th><th scope="col">Last run</th><th scope="col">Result</th><th scope="col">Next run</th><th scope="col" class="right">Run it</th></tr></thead><tbody>${jobs.map((j) => {
        const cron = describeCron(j.job.schedule, w.timeZone);
        const last = j.job.last;
        let result;
        if (j.job.running) result = `<span class="chip chip-neutral">Running</span>`;
        else if (!last) result = `<span class="tiny muted">Not run since the worker started</span>`;
        else if (last.ok === false) result = `<span class="chip chip-bad">Failed</span><div class="tiny muted">${esc(last.error || "")}</div>`;
        else result = `<span class="chip chip-ok">OK</span><div class="tiny muted">${esc(last.summary || "")}</div>`;
        return `<tr><td><div class="gr-title">${esc(j.name)}</div><div class="tiny muted">${esc(j.what)}</div></td>
          <td class="nowrap">${esc(cron.words)}</td>
          <td class="num nowrap">${last ? esc(fmtDateTime(last.startedAt)) + (last.source === "manual" ? `<div class="tiny muted">started by hand</div>` : "") : "—"}</td>
          <td>${result}</td>
          <td class="num nowrap">${cron.next ? esc(fmtDateTime(cron.next.toISOString())) : "—"}</td>
          <td class="right"><button type="button" class="btn btn-xs" data-job="${j.key}" ${j.job.running ? "disabled" : ""}>${icon("play", 14)}Run now</button></td></tr>`;
      }).join("")}</tbody></table></div>`;
    }

    // Deployment
    const facts = [
      ["Version", h.api.version ? `${h.api.version} (API image)` : "Not recorded (GIT_SHA is set by CI builds)"],
      ["API", `Up ${fmtDuration(h.api.uptime)} · Node ${h.api.node}`],
      ["Worker", w ? `Up ${fmtDuration(w.uptime)} · ${w.environment} · times in ${w.timeZone}` : "Not reachable"],
      ["GR table", w?.tables?.resolutions || (h.database.ok ? h.database.grTable : "Unknown")],
      ["Users table", w?.tables?.users || (h.database.ok ? h.database.usersTable : "Unknown")],
    ];
    $("health-deploy").innerHTML = facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  }

  function initHealth() {
    $("health-refresh").addEventListener("click", loadHealth);
    $("health-jobs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-job]");
      if (b) startJob(b.dataset.job, b);
    });
  }

  // ------------------------------------------------------------------ boot
  function init() {
    hydrateIcons();
    state.session = loadSession();
    $("login-form").addEventListener("submit", handleLogin);
    $("logout-btn").addEventListener("click", () => signOut());
    initSubscriberFilters();
    initUserView();
    initGrs();
    initHealth();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.session) { clearTimeout(waTimer); pollWa(); }
    });
    window.addEventListener("hashchange", route);
    route();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
