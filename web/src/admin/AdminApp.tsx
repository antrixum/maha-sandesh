import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation } from "react-router";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { errorText, request } from "../lib/api";
import { useTitle } from "../lib/useTitle";
import { ChatPage } from "./Chat";
import { ConsoleProvider, useConsole } from "./ConsoleContext";
import { Grs } from "./Grs";
import { HealthPage } from "./HealthPage";
import { IndexingPage } from "./Indexing";
import { KnowledgePage } from "./Knowledge";
import { senderView } from "./sender";
import { loadAdminSession, OFFLINE, storeAdminSession, type AdminSession } from "./session";
import { SubscriberPage } from "./SubscriberPage";
import { Subscribers } from "./Subscribers";
import "../styles/admin.css";

export default function AdminApp() {
  const [session, setSession] = useState(loadAdminSession);
  const [notice, setNotice] = useState("");
  const { toast, toastNode } = useToast(4500);

  const signIn = (s: AdminSession) => {
    storeAdminSession(s);
    setNotice("");
    setSession(s);
  };
  const signOut = useCallback((message = "") => {
    storeAdminSession(null);
    setNotice(message);
    setSession(null);
  }, []);
  const onExpired = useCallback(() => signOut("Your admin session has ended. Please sign in again."), [signOut]);

  return (
    <div className="admin">
      <meta name="robots" content="noindex, nofollow" />
      <div className="topband" />
      {session ? (
        <ConsoleProvider session={session} onExpired={onExpired} toast={toast}>
          <Routes>
            <Route element={<ConsoleLayout onSignOut={() => signOut()} />}>
              <Route path="subscribers" element={<Subscribers />} />
              <Route path="subscribers/:phone" element={<SubscriberPage />} />
              <Route path="grs" element={<Grs />} />
              <Route path="indexing" element={<IndexingPage />} />
              <Route path="knowledge" element={<KnowledgePage />} />
              <Route path="chat" element={<ChatPage />} />
              <Route path="health" element={<HealthPage />} />
              <Route path="*" element={<Navigate to="/admin/subscribers" replace />} />
            </Route>
          </Routes>
        </ConsoleProvider>
      ) : <Login notice={notice} onSignIn={signIn} />}
      {toastNode}
    </div>
  );
}

function Login({ notice, onSignIn }: { notice: string; onSignIn: (s: AdminSession) => void }) {
  useTitle("Sign in · MahaSandesh admin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(notice);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!username.trim() || !password) return setError("Enter the username and password.");
    setBusy(true);
    setError("");
    try {
      const data = await request<Partial<AdminSession>>("/api/admin/login", { method: "POST", body: { username: username.trim(), password }, offlineText: OFFLINE });
      if (!data.token) throw new Error("Sign-in failed.");
      onSignIn({ token: data.token, admin: data.admin ?? null });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <main className="login-main">
      <section className="login-card" aria-labelledby="login-h">
        <div className="brand"><span className="brand-mark"><Icon name="msg" size={18} /></span><span className="brand-name">MahaSandesh <span>Admin</span></span></div>
        <h1 id="login-h">Sign in to the admin console</h1>
        {error && <p className="alert alert-bad" role="alert">{error}</p>}
        <form className="stack gap-14" noValidate onSubmit={submit}>
          <label className="field"><span className="field-label"><Icon name="user" />Username</span>
            <input className="input" type="text" autoComplete="username" required autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
          <label className="field"><span className="field-label"><Icon name="lock" />Password</span>
            <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-primary btn-block" disabled={busy} aria-busy={busy}><Icon name="login" />Sign in</button>
        </form>
        <p className="tiny muted login-note"><Icon name="shield" /><span>For MahaSandesh operators only. Sessions end after 12 hours or when the server restarts. <Link to="/">Public portal</Link></span></p>
      </section>
    </main>
  );
}

function ConsoleLayout({ onSignOut }: { onSignOut: () => void }) {
  const { pathname } = useLocation();
  // Braces matter: newer browsers return a Promise from scrollTo, and React
  // would call a returned value as the effect's cleanup and crash.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <>
      <header className="admin-header">
        <Link className="brand" to="/admin/subscribers"><span className="brand-mark"><Icon name="msg" size={18} /></span><span className="brand-name">MahaSandesh <span>Admin</span></span></Link>
        <nav className="admin-nav" aria-label="Admin">
          <NavLink className="nav-link" to="/admin/subscribers"><Icon name="users" size={18} />Subscribers</NavLink>
          <NavLink className="nav-link" to="/admin/grs"><Icon name="file" size={18} />GRs</NavLink>
          <NavLink className="nav-link" to="/admin/indexing"><Icon name="database" size={18} />Indexing</NavLink>
          <NavLink className="nav-link" to="/admin/knowledge"><Icon name="file" size={18} />Knowledge</NavLink>
          <NavLink className="nav-link" to="/admin/chat"><Icon name="msg" size={18} />Chat</NavLink>
          <NavLink className="nav-link" to="/admin/health"><Icon name="activity" size={18} />System health</NavLink>
        </nav>
        <div className="header-end">
          <Link className="small" to="/">Public portal <Icon name="external" size={14} /></Link>
          <button type="button" className="btn" onClick={onSignOut}><Icon name="logout" />Sign out</button>
        </div>
      </header>
      <SenderBanner />
      <Outlet />
    </>
  );
}

/** On every page while alerts or sign-in codes can't go out. */
function SenderBanner() {
  const { sender } = useConsole();
  const { pathname } = useLocation();
  const banner = sender.status && senderView(sender.status).banner;
  if (!banner) return null;
  return (
    <div className="banner banner-bad" role="status">
      <div className="wrap banner-inner">
        <Icon name="alertRound" size={18} />
        <span><strong>{banner.title}</strong> {banner.text}</span>
        {/* The sender card is on the Subscribers page, so the link is not needed there. */}
        {banner.link && pathname !== "/admin/subscribers" && <Link to="/admin/subscribers">Link the sender</Link>}
      </div>
    </div>
  );
}
