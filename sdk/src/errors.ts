import type { Scope } from "./schemas/common.js";

export interface ErrorDetails {
  status: number;
  code: string;
  message: string;
  requestId?: string | undefined;
  fields?: Record<string, string> | undefined;
  requiredScope?: Scope | undefined;
  retryAfterMs?: number | undefined;
}

/** Base class for every error the SDK throws for an API response. */
export class EmailQoError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  constructor(d: ErrorDetails) {
    super(d.requestId ? `${d.message} (request ${d.requestId})` : d.message);
    this.name = new.target.name;
    this.status = d.status;
    this.code = d.code;
    this.requestId = d.requestId;
  }
}

export class AuthError extends EmailQoError {}
export class NotFoundError extends EmailQoError {}
/** State conflict, e.g. editing an active campaign or launching with a stale preview. */
export class ConflictError extends EmailQoError {}

export class ScopeError extends EmailQoError {
  readonly requiredScope: Scope | undefined;
  constructor(d: ErrorDetails) {
    super(d);
    this.requiredScope = d.requiredScope;
  }
}

export class ValidationError extends EmailQoError {
  readonly fields: Record<string, string>;
  constructor(d: ErrorDetails) {
    super(d);
    this.fields = d.fields ?? {};
  }
}

export class RateLimitError extends EmailQoError {
  readonly retryAfterMs: number | undefined;
  constructor(d: ErrorDetails) {
    super(d);
    this.retryAfterMs = d.retryAfterMs;
  }
}

/** Network failure or timeout: no HTTP response was received. */
export class ConnectionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ConnectionError";
  }
}

/** The API answered with a body that doesn't match the SDK's schema (only when validateResponses is on). */
export class ResponseValidationError extends Error {
  constructor(
    readonly route: string,
    readonly issues: unknown,
  ) {
    super(`Response from ${route} did not match the expected schema`);
    this.name = "ResponseValidationError";
  }
}

export function errorFromResponse(d: ErrorDetails): EmailQoError {
  switch (d.status) {
    case 401:
      return new AuthError(d);
    case 403:
      return d.code === "insufficient_scope" ? new ScopeError(d) : new AuthError(d);
    case 404:
      return new NotFoundError(d);
    case 409:
      return new ConflictError(d);
    case 400:
    case 422:
      return new ValidationError(d);
    case 429:
      return new RateLimitError(d);
    default:
      return new EmailQoError(d);
  }
}
