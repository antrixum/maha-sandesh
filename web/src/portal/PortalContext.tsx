import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLocation, useNavigate } from "react-router";
import { useToast } from "../components/Toast";
import { ApiError, request, type RequestOptions } from "../lib/api";
import { readJson, writeJson } from "../lib/storage";
import type { Choices } from "./choices";
import { ConfirmDialog, type ConfirmRequest } from "./ConfirmDialog";
import type { PendingSignup, PortalUser, Session } from "./types";

const SESSION_KEY = "ms_session";
const SIGNUP_KEY = "ms_signup";

interface PortalState {
  session: Session | null;
  saveSession: (s: Session | null) => void;
  updateUser: (u: PortalUser) => void;
  /** Ends the session and goes to the given page. */
  signOut: (to: string, message?: string) => void;
  pending: PendingSignup | null;
  setPending: (p: PendingSignup | null) => void;
  /** Choices made during sign-up, kept if the person goes back to step 1. */
  signupDraft: RefObject<Choices | null>;
  /** Where a page that needs a session sends people without one. */
  exitTo: (fallback: string) => string;
  /** A request that carries the session. A 401 signs the person out. */
  authed: <T>(path: string, options?: RequestOptions) => Promise<T>;
  /** Reloads the profile; returns it only if it changed. */
  refreshMe: () => Promise<PortalUser | null>;
  toast: (text: string) => void;
  confirm: (title: string, text: string, okLabel: string) => Promise<boolean>;
}

const PortalContext = createContext<PortalState | null>(null);

export function usePortal(): PortalState {
  const ctx = useContext(PortalContext);
  if (!ctx) throw new Error("usePortal must be used inside PortalProvider");
  return ctx;
}

export function PortalProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { toast, toastNode } = useToast(4000);
  const [session, setSession] = useState<Session | null>(() => readJson<Session>(localStorage, SESSION_KEY));
  const [pending, setPendingState] = useState<PendingSignup | null>(() => readJson<PendingSignup>(sessionStorage, SIGNUP_KEY));
  const [question, setQuestion] = useState<ConfirmRequest | null>(null);
  const sessionRef = useRef(session); // the latest session, for requests already under way
  const signupDraft = useRef<Choices | null>(null);
  const exit = useRef<string | null>(null);

  useEffect(() => localStorage.removeItem("maha_gr_user"), []); // pre-redesign session (birth-year sign-in)
  useEffect(() => {
    if (pathname !== "/my-alerts" && pathname !== "/choose") exit.current = null;
  }, [pathname]);

  const saveSession = useCallback((s: Session | null) => {
    sessionRef.current = s;
    writeJson(localStorage, SESSION_KEY, s);
    setSession(s);
  }, []);

  const updateUser = useCallback((user: PortalUser) => {
    if (sessionRef.current) saveSession({ ...sessionRef.current, user });
  }, [saveSession]);

  const setPending = useCallback((p: PendingSignup | null) => {
    writeJson(sessionStorage, SIGNUP_KEY, p);
    setPendingState(p);
  }, []);

  const signOut = useCallback((to: string, message?: string) => {
    exit.current = to;
    signupDraft.current = null;
    saveSession(null);
    if (message) toast(message);
    navigate(to);
  }, [navigate, saveSession, toast]);

  const authed = useCallback(async <T,>(path: string, options: RequestOptions = {}): Promise<T> => {
    try {
      return await request<T>(path, { ...options, token: sessionRef.current?.token });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) signOut("/sign-in", "Please sign in again.");
      throw err;
    }
  }, [signOut]);

  const refreshMe = useCallback(async () => {
    if (!sessionRef.current) return null;
    try {
      const { user } = await authed<{ user: PortalUser }>("/api/me");
      if (!sessionRef.current || JSON.stringify(user) === JSON.stringify(sessionRef.current.user)) return null;
      updateUser(user);
      return user;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) signOut("/", "That profile no longer exists.");
      return null;
    }
  }, [authed, signOut, updateUser]);

  const confirm = useCallback(
    (title: string, text: string, okLabel: string) => new Promise<boolean>((resolve) => setQuestion({ title, text, okLabel, resolve })),
    [],
  );

  const value = useMemo<PortalState>(() => ({
    session, saveSession, updateUser, signOut, pending, setPending, signupDraft,
    exitTo: (fallback) => exit.current ?? fallback,
    authed, refreshMe, toast, confirm,
  }), [session, saveSession, updateUser, signOut, pending, setPending, authed, refreshMe, toast, confirm]);

  return (
    <PortalContext value={value}>
      {children}
      {toastNode}
      {question && <ConfirmDialog request={question} onClose={() => setQuestion(null)} />}
    </PortalContext>
  );
}
