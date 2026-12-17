import { authHeaders, type ResolvedConfig } from "./config.js";
import { ConnectionError, errorFromResponse } from "./errors.js";
import type { HttpMethod } from "./routes.js";

export interface TransportRequest {
  method: HttpMethod;
  /** Already-built path, e.g. "/contacts/ct_1". */
  path: string;
  query?: Record<string, unknown> | undefined;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface TransportResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Everything below the resource layer. The HTTP transport talks to the real
 * API; the mock transport (src/mock) answers in memory. Both speak the same
 * method + path + JSON contract, so swapping one for the other changes nothing
 * above this line.
 */
export interface Transport {
  send(req: TransportRequest): Promise<TransportResponse>;
}

export function toQueryString(query: Record<string, unknown> | undefined): string {
  if (!query) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((x) => sp.append(k, String(x)));
    else sp.append(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

function parseRetryAfter(h: string | undefined): number | undefined {
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(h);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

export class HttpTransport implements Transport {
  constructor(private readonly cfg: ResolvedConfig) {}

  async send(req: TransportRequest): Promise<TransportResponse> {
    const url = `${this.cfg.baseUrl}${req.path}${toQueryString(req.query)}`;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": this.cfg.userAgent,
      ...authHeaders(this.cfg.apiKey),
      ...req.headers,
    };
    if (req.body !== undefined) headers["Content-Type"] = "application/json";

    let attempt = 0;
    for (;;) {
      let res: Response;
      try {
        res = await this.cfg.fetch(url, {
          method: req.method,
          headers,
          body: req.body === undefined ? undefined : JSON.stringify(req.body),
          signal: AbortSignal.timeout(this.cfg.timeoutMs),
        });
      } catch (err) {
        if (attempt < this.cfg.maxRetries) {
          await sleep(backoff(attempt++));
          continue;
        }
        const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
        throw new ConnectionError(
          timedOut ? `Request to ${req.method} ${req.path} timed out` : `Network error calling ${req.method} ${req.path}`,
          { cause: err },
        );
      }

      const resHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => (resHeaders[k.toLowerCase()] = v));
      const text = await res.text();
      let body: unknown = undefined;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
      }

      if (res.ok) return { status: res.status, headers: resHeaders, body };

      const retryAfterMs = parseRetryAfter(resHeaders["retry-after"]);
      // 409 idempotency_in_progress: an identical request (same Idempotency-Key) is still running; wait and retry.
      const inProgress = res.status === 409 && (body as { error?: { code?: string } } | undefined)?.error?.code === "idempotency_in_progress";
      if ((RETRYABLE.has(res.status) || inProgress) && attempt < this.cfg.maxRetries) {
        await sleep(retryAfterMs ?? backoff(attempt));
        attempt++;
        continue;
      }
      throw toApiError(res.status, body, resHeaders, retryAfterMs);
    }
  }
}

function backoff(attempt: number): number {
  return Math.min(8000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
}

export function toApiError(
  status: number,
  body: unknown,
  headers: Record<string, string>,
  retryAfterMs?: number,
) {
  const e = (body as { error?: Record<string, unknown> } | undefined)?.error;
  return errorFromResponse({
    status,
    code: typeof e?.code === "string" ? e.code : `http_${status}`,
    message: typeof e?.message === "string" ? e.message : `EmailQo API returned HTTP ${status}`,
    requestId: (typeof e?.request_id === "string" ? e.request_id : undefined) ?? headers["x-request-id"],
    fields: e?.fields as Record<string, string> | undefined,
    requiredScope: e?.required_scope as never,
    retryAfterMs,
  });
}
