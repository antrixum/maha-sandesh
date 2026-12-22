import { useEffect, useRef } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { Icon } from "../components/Icon";
import { PortalProvider, usePortal } from "./PortalContext";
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
    if (pathname !== "/latest") window.scrollTo(0, 0); // Home scrolls to the list itself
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
          <span className="footer-links"><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/sms-consent">SMS consent</a><Link className="quiet" to="/admin">Admin sign-in</Link></span>
        </div>
      </footer>
    </>
  );
}

function Header() {
  const { session, signOut } = usePortal();
  const { pathname } = useLocation();
  const asking = pathname === "/" || pathname.startsWith("/chat");
  const name = session?.user?.first_name;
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
        <NavLink className="nav-link" to="/alerts"><Icon name="bell" size={18} />WhatsApp alerts</NavLink>
        <NavLink className="nav-link" to="/latest"><Icon name="list" size={18} />Latest GRs</NavLink>
        <NavLink className="nav-link" to="/translate"><Icon name="translate" size={18} />Translate a GR</NavLink>
        <NavLink className="nav-link" to="/how"><Icon name="help" size={18} />How matching works</NavLink>
      </nav>
      <div className="header-end">
        {session ? (
          <>
            <span className="who">{name ? `Signed in as ${name}` : "Signed in"}</span>
            <Link className="btn" to="/my-alerts"><Icon name="bell" />My alerts</Link>
            <button className="btn" type="button" onClick={() => signOut("/", "Signed out.")}><Icon name="logout" />Sign out</button>
          </>
        ) : (
          <Link className="btn" to="/sign-in"><Icon name="login" />Sign in</Link>
        )}
      </div>
    </header>
  );
}
