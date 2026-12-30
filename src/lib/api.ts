export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type TokenGetter = () => string | null;
type UnauthorizedHandler = () => void;
type TokenSetter = (token: string) => void;

interface Scope { token: TokenGetter; onUnauthorized: UnauthorizedHandler; onRenewed: TokenSetter }

const scopes: Record<"owner" | "customer", Scope> = {
  owner: { token: () => null, onUnauthorized: () => {}, onRenewed: () => {} },
  customer: { token: () => null, onUnauthorized: () => {}, onRenewed: () => {} },
};

export function configureScope(scope: "owner" | "customer", token: TokenGetter, onUnauthorized: UnauthorizedHandler, onRenewed: TokenSetter) {
  scopes[scope] = { token, onUnauthorized, onRenewed };
}

async function request<T>(scope: "owner" | "customer" | "public", method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const s = scope === "public" ? null : scopes[scope];
  const token = s?.token();
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "NETWORK", "No internet connection. Please check and try again.");
  }
  const renewed = res.headers.get("X-Session-Token");
  if (renewed && s && token) s.onRenewed(renewed);
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && s) s.onUnauthorized();
    const err = data?.error;
    throw new ApiError(res.status, err?.code ?? "ERROR", err?.message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

function client(scope: "owner" | "customer" | "public") {
  return {
    get: <T = any>(path: string) => request<T>(scope, "GET", path),
    post: <T = any>(path: string, body: unknown = {}) => request<T>(scope, "POST", path, body),
    patch: <T = any>(path: string, body: unknown = {}) => request<T>(scope, "PATCH", path, body),
    del: <T = any>(path: string) => request<T>(scope, "DELETE", path),
  };
}

export const api = client("owner");
export const portalApi = client("customer");
export const publicApi = client("public");

export async function downloadFile(path: string, filename: string) {
  const token = scopes.owner.token();
  const res = await fetch(`/api/v1${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new ApiError(res.status, "DOWNLOAD", "Download failed");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  });
  const s = p.toString();
  return s ? `?${s}` : "";
}
