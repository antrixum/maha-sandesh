const API_BASE = (import.meta.env.VITE_API_BASE ?? "").trim().replace(/\/+$/, "");

/** Every request and every link to a file served by the API goes through this. */
export function apiUrl(path: string): string {
  return API_BASE && path.startsWith("/") ? API_BASE + path : path;
}

export interface ApiErrorData {
  error?: string;
  code?: string;
  resend_in?: number;
  locked_until?: string;
}

export class ApiError extends Error {
  /** HTTP status; 0 when the server could not be reached. */
  readonly status: number;
  readonly data: ApiErrorData;
  constructor(status: number, data: ApiErrorData, fallback: string) {
    super(data.error || fallback);
    this.status = status;
    this.data = data;
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  token?: string;
  cache?: RequestCache;
  /** Text shown when the server cannot be reached. */
  offlineText?: string;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, token, cache, offlineText = "No connection. Check your internet and try again." } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(apiUrl(path), { method, headers, cache, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, {}, offlineText);
  }
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data ?? {}) as ApiErrorData, "Something went wrong. Please try again.");
  return data as T;
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
