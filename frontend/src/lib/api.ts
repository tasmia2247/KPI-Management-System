/**
 * Web API client. Every call goes to /api/v1 on this origin (proxied to the
 * NestJS API by Next.js), carries the CSRF header, unwraps the standard
 * `{ data, meta }` envelope and turns the standard error envelope into an
 * ApiError. An expired access token is refreshed once, transparently.
 */
const BASE = "/api/v1";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: string[],
    readonly requestId?: string,
  ) {
    super(message);
  }

  /** Message plus any field-level details, for showing in a form. */
  get lines(): string[] {
    return [this.message, ...(this.details ?? [])];
  }
}

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

type Query = Record<string, string | number | boolean | null | undefined>;

function url(path: string, query?: Query): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
  }
  const qs = params.toString();
  return `${BASE}${path}${qs ? `?${qs}` : ""}`;
}

let refreshing: Promise<boolean> | null = null;
/** One refresh at a time, shared by every request that hits a 401. */
function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(`${BASE}/auth/refresh`, {
    method: "POST",
    headers: { "X-Requested-With": "XMLHttpRequest" },
    credentials: "same-origin",
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

function redirect(to: string) {
  if (typeof window !== "undefined" && !window.location.pathname.startsWith(to)) {
    window.location.assign(to);
  }
}

async function toError(res: Response): Promise<ApiError> {
  const body = await res.json().catch(() => null);
  const e = body?.error;
  return new ApiError(
    res.status,
    e?.code ?? "ERROR",
    e?.message ?? `Request failed (${res.status})`,
    Array.isArray(e?.details) ? e.details.map(String) : undefined,
    body?.requestId,
  );
}

async function send(
  method: string,
  path: string,
  init: { query?: Query; body?: unknown; form?: FormData } = {},
  retried = false,
): Promise<Response> {
  const headers: Record<string, string> = { "X-Requested-With": "XMLHttpRequest" };
  let body: BodyInit | undefined;
  if (init.form) body = init.form;
  else if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  const res = await fetch(url(path, init.query), {
    method,
    headers,
    body,
    credentials: "same-origin",
    cache: "no-store",
  });
  if (res.ok) return res;

  const error = await toError(res);
  const isAuthCall = path.startsWith("/auth/") && path !== "/auth/me";
  if (res.status === 401 && !isAuthCall && !retried && error.code === "UNAUTHENTICATED") {
    if (await refreshSession()) return send(method, path, init, true);
  }
  if (res.status === 401 && !isAuthCall) redirect("/login");
  if (error.code === "PASSWORD_CHANGE_REQUIRED") redirect("/change-password");
  throw error;
}

async function json<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  return ((await res.json()) as { data: T }).data;
}

export const api = {
  get: async <T>(path: string, query?: Query) => json<T>(await send("GET", path, { query })),
  post: async <T>(path: string, body: unknown = {}) => json<T>(await send("POST", path, { body })),
  put: async <T>(path: string, body: unknown) => json<T>(await send("PUT", path, { body })),
  patch: async <T>(path: string, body: unknown) => json<T>(await send("PATCH", path, { body })),
  delete: async <T>(path: string) => json<T>(await send("DELETE", path)),

  /** Paginated list: returns the rows and the paging metadata. */
  page: async <T>(path: string, query?: Query) => {
    const res = await send("GET", path, { query });
    return (await res.json()) as { data: T[]; meta: PageMeta };
  },

  upload: async <T>(path: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return json<T>(await send("POST", path, { form }));
  },

  /** Downloads a file through an authorised endpoint and saves it locally. */
  download: async (path: string, query?: Query, fallbackName = "download") => {
    const res = await send("GET", path, { query });
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = /filename="?([^";]+)"?/.exec(disposition);
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = match ? decodeURIComponent(match[1]) : fallbackName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  },
};

export function errorLines(err: unknown): string[] {
  if (err instanceof ApiError) return err.lines;
  if (err instanceof Error) return [err.message];
  return ["Something went wrong. Please try again."];
}
