/** Profile as GET /api/me returns it (toPublicUser in api/server.js). */
export interface PortalUser {
  phone: string;
  first_name?: string;
  last_name?: string;
  role_preset?: string | null;
  selected_presets?: string[] | null;
  preferred_departments?: (number | string)[];
  preferred_intents?: string[];
  preferred_districts?: string[];
  department_intents?: Record<string, string[]>;
  exclude_amendments?: boolean;
  is_active?: boolean;
  pro_sub?: number | string | null;
  /** A password is set (C.28). */
  has_password?: boolean;
  /** Confirmed by a WhatsApp code; only confirmed numbers get alerts. */
  phone_verified?: boolean;
  /** Where they say they work ("state/27", "pmc/water", "public/citizen"), only to order Ask's results. */
  work_unit?: string | null;
  /** Off: Ask ignores where they work. */
  personal_answers?: boolean;
}

export interface Session { token: string; user: PortalUser }

/** Sign-up details kept between step 1 and confirming the code. */
export interface PendingSignup {
  phone: string;
  first_name: string;
  last_name: string;
  sent_to: string;
  sent_at: number;
  resend_in: number;
}

export interface Gr {
  code: string;
  title: string;
  title_mr?: string | null;
  date: string | null;
  pdf: string | null;
  department: number | null;
}

export interface CodeSent { sent_to?: string; resend_in?: number }
