// ============================================================================
// PROVISIONAL CONNECTION SETTINGS
// The real base URL and auth header are not final. Change them here.
// ============================================================================

/** Placeholder until the public API ships. Override with EMAILQO_BASE_URL. */
export const DEFAULT_BASE_URL = "https://emailqo.com/api/v1";

/** API keys and OAuth access tokens are both sent as a bearer token. */
export function authHeaders(apiKey: string): Record<string, string> {
  return { Authorization: `Bearer ${apiKey}` };
}

export const SDK_VERSION = "0.1.0";

/** Using this as the API key runs against the built-in demo workspace (sample data, no network). */
export const DEMO_API_KEY = "demo";

export interface EmailQoOptions {
  /** Default: process.env.EMAILQO_API_KEY */
  apiKey?: string;
  /** Default: process.env.EMAILQO_BASE_URL, then DEFAULT_BASE_URL */
  baseUrl?: string;
  /** Use the in-memory mock instead of the network. Default: EMAILQO_MOCK === "1" */
  mock?: boolean;
  /** Per-request timeout. Default 30 000 ms. */
  timeoutMs?: number;
  /** Retries for 429, 5xx and network errors. Default 2. */
  maxRetries?: number;
  /** Injectable fetch (tests, Zapier's z.request adapter, n8n). Default: global fetch. */
  fetch?: typeof fetch;
  /** Appended to the SDK's user agent, e.g. "emailqo-mcp/0.1.0". */
  userAgent?: string;
  /** Validate every response against the schemas. Default false; contract tests turn it on. */
  validateResponses?: boolean;
  /**
   * Workspace for agency keys: "own" or a client id (see `workspaces.list()`).
   * Sent as the EmailQo-Workspace header. Default: process.env.EMAILQO_WORKSPACE, else the key's own workspace.
   */
  workspace?: string;
}

export interface ResolvedConfig {
  apiKey: string;
  baseUrl: string;
  mock: boolean;
  timeoutMs: number;
  maxRetries: number;
  fetch: typeof fetch;
  userAgent: string;
  validateResponses: boolean;
  workspace: string | undefined;
}

function env(name: string): string | undefined {
  // Guarded so the SDK also loads where `process` doesn't exist.
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const v = p?.env?.[name];
  return v === undefined || v === "" ? undefined : v;
}

export function resolveConfig(opts: EmailQoOptions = {}): ResolvedConfig {
  const mockEnv = env("EMAILQO_MOCK");
  const mock = opts.mock ?? (mockEnv === "1" || mockEnv === "true" || (opts.apiKey ?? env("EMAILQO_API_KEY")) === DEMO_API_KEY);
  const apiKey = opts.apiKey ?? env("EMAILQO_API_KEY") ?? (mock ? "eqk_mock" : undefined);
  if (!apiKey) {
    throw new Error(
      "EmailQo API key missing. Pass { apiKey } or set the EMAILQO_API_KEY environment variable " +
        "(or use the API key \"demo\" to try it with sample data).",
    );
  }
  const baseUrl = (opts.baseUrl ?? env("EMAILQO_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const f = opts.fetch ?? globalThis.fetch;
  if (!mock && typeof f !== "function") throw new Error("No fetch implementation available; pass { fetch }.");
  return {
    apiKey,
    baseUrl,
    mock,
    timeoutMs: opts.timeoutMs ?? 30_000,
    maxRetries: opts.maxRetries ?? 2,
    fetch: f,
    userAgent: `emailqo-sdk-js/${SDK_VERSION}${opts.userAgent ? ` ${opts.userAgent}` : ""}`,
    validateResponses: opts.validateResponses ?? false,
    workspace: opts.workspace ?? env("EMAILQO_WORKSPACE"),
  };
}
