import type { z } from "zod";
import type { ResolvedConfig } from "./config.js";
import { ResponseValidationError, ValidationError } from "./errors.js";
import { buildPath, routes, type RouteKey } from "./routes.js";
import type { Transport } from "./transport.js";
import type { Page } from "./schemas/common.js";
import { randomUUID } from "./runtime.js";

/** Options accepted by every mutating SDK method. */
export interface RequestOptions {
  /** Validate and return the would-be result without persisting anything. Only on routes that support it. */
  dryRun?: boolean;
  /** Safe-retry key. Generated automatically for every mutating request if omitted. */
  idempotencyKey?: string;
}

interface CallArgs {
  params?: Record<string, string>;
  query?: unknown;
  body?: unknown;
  options?: RequestOptions | undefined;
}

type ResponseOf<K extends RouteKey> = z.infer<(typeof routes)[K]["response"]>;

function newIdempotencyKey(): string {
  return randomUUID();
}

export class Core {
  constructor(
    readonly config: ResolvedConfig,
    readonly transport: Transport,
  ) {}

  async call<K extends RouteKey>(key: K, args: CallArgs = {}): Promise<ResponseOf<K>> {
    const route = routes[key];
    const def = route as { query?: z.ZodType; body?: z.ZodType; dryRun?: boolean };

    let query = args.query as Record<string, unknown> | undefined;
    if (def.query && query !== undefined) query = this.parseInput(key, def.query, query) as Record<string, unknown>;
    let body = args.body;
    if (def.body) body = this.parseInput(key, def.body, body ?? {});

    const headers: Record<string, string> = {};
    if (this.config.workspace) headers["EmailQo-Workspace"] = this.config.workspace;
    if (route.method !== "GET") headers["Idempotency-Key"] = args.options?.idempotencyKey ?? newIdempotencyKey();
    if (args.options?.dryRun) {
      if (!def.dryRun) throw new Error(`${key} does not support dryRun`);
      query = { ...query, dry_run: true };
    }

    const res = await this.transport.send({
      method: route.method,
      path: buildPath(route.path, args.params),
      query,
      body,
      headers,
    });

    if (this.config.validateResponses) {
      const parsed = route.response.safeParse(res.body);
      if (!parsed.success) throw new ResponseValidationError(key, parsed.error.issues);
    }
    return res.body as ResponseOf<K>;
  }

  private parseInput(key: string, schema: z.ZodType, value: unknown): unknown {
    const r = schema.safeParse(value);
    if (r.success) return r.data;
    const fields: Record<string, string> = {};
    for (const issue of r.error.issues) fields[issue.path.join(".") || "(root)"] = issue.message;
    throw new ValidationError({
      status: 0,
      code: "invalid_request",
      message: `Invalid input for ${key}: ${Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join("; ")}`,
      fields,
    });
  }
}

/** Walk every page of a cursor-paginated list. */
export async function* iteratePages<T, P extends object>(
  fetchPage: (params: P & { cursor?: string | undefined }) => Promise<Page<T>>,
  params: P & { cursor?: string | undefined },
): AsyncGenerator<T, void, undefined> {
  let cursor = params.cursor;
  for (;;) {
    const page = await fetchPage({ ...params, cursor });
    yield* page.data;
    if (!page.next_cursor) return;
    cursor = page.next_cursor;
  }
}
