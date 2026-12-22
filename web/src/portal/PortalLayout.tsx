import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { Icon } from "../components/Icon";
import { mask } from "./format";
import { PortalProvider, usePortal } from "./PortalContext";
import { SIGN_IN_RETURN } from "./SignIn";
import "../styles/portal.css";

export function PortalLayout() {
  return (
    <div className="portal">
      <PortalProvider>
        <Shell />
      </PortalProvider>
    </div>
  );
}

function Shell() {
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname]);
  return (
    <>
      <a className="sr-only" href="#main">Skip to content</a>
      <div className="topband" />
      <Header />
      <main id="main" tabIndex={-1} ref={main}><Outlet /></main>
      <footer className="site-footer">
        <div className="footer-inner">
          <span className="disclaimer"><Icon name="info" style={{ marginTop: 2 }} /><span>MahaSandesh is an independent service of Antrixum Systems Pvt Ltd. It is not an official Government of Maharashtra website.</span></span>
          <span className="footer-links"><Link to="/how">How matching works</Link><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/sms-consent">SMS consent</a><Link className="quiet" to="/admin">Admin sign-in</Link></span>
        </div>
      </footer>
    </>
  );
}

function Header() {
  const { session } = usePortal();
  const { pathname } = useLocation();
  const asking = pathname === "/" || pathname.startsWith("/chat");
  return (
    <header className="site-header">
      <Link className="brand" to="/">
        <span className="brand-mark"><Icon name="msg" size={18} /></span>
        <span className="brand-text">
          <span className="brand-name">MahaSandesh <span lang="mr">महासंदेश</span></span>
          <span className="brand-sub">Maharashtra GR alerts on WhatsApp</span>
        </span>
      </Link>
      <nav className="main-nav" aria-label="Main">
        {/* Active on / and on a conversation's /chat/<id> */}
        <Link className={`nav-link${asking ? " active" : ""}`} to="/" aria-current={asking ? "page" : undefined}><Icon name="msg" size={18} />Ask</Link>
        <NavLink className="nav-link" to="/latest"><Icon name="list" size={18} />Latest GRs</NavLink>
        <NavLink className="nav-link" to="/translate"><Icon name="translate" size={18} />Translate a GR</NavLink>
      </nav>
      <div className="header-end">
        {session ? <AccountMenu /> : (
          <>
            {pathname !== "/alerts" && <Link className="btn btn-primary header-cta" to="/alerts" aria-label="Get WhatsApp alerts"><Icon name="bell" /><span className="header-cta-text">Get WhatsApp alerts</span></Link>}
            <Link className="btn" to={SIGN_IN_RETURN.test(pathname) ? `/sign-in?next=${encodeURIComponent(pathname)}` : "/sign-in"}><Icon name="login" />Sign in</Link>
          </>
        )}
      </div>
    </header>
  );
}

/** The usual account menu: who is signed in, Settings (alerts and sign-in), Sign out. */
function AccountMenu() {
  const { session, signOut } = usePortal();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const user = session?.user;
  const name = user?.first_name?.trim() || "Account";

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); };
  }, [open]);

  return (
    <div className="account" ref={box}>
      <button ref={button} type="button" className="btn account-btn" aria-expanded={open} aria-controls="account-menu" onClick={() => setOpen(!open)}>
        <span className="avatar" aria-hidden="true">{name.charAt(0).toUpperCase()}</span>
        <span className="account-name">{name}</span>
        <Icon name="chevron" size={16} />
      </button>
      {open && (
        <div className="account-menu" id="account-menu">
          <div className="account-who">
            <span>Signed in as <strong>{user?.first_name || "you"}</strong></span>
            {user?.phone && <span className="tiny muted">WhatsApp {mask(user.phone.slice(-10))}</span>}
          </div>
          <Link className="menu-item" to="/settings" onClick={() => setOpen(false)} aria-current={pathname === "/settings" ? "page" : undefined}><Icon name="bell" />Settings</Link>
          <button type="button" className="menu-item" onClick={() => signOut("/", "Signed out.")}><Icon name="logout" />Sign out</button>
        </div>
      )}
    </div>
  );
}
