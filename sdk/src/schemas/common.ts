// PROVISIONAL: shared shapes for the EmailQo public API.
// Wire format is snake_case end to end: the SDK, MCP tool arguments and the
// HTTP JSON all use the same field names, so there is no mapping layer.
import { z } from "zod";

export const Id = z.string().min(1);
export const Timestamp = z.string().describe("ISO 8601 timestamp, UTC");
export const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

export const Scope = z.enum([
  "read",
  "contacts:write",
  "campaigns:write",
  "campaigns:send",
  "deliverability:write",
  "webhooks:manage",
]);
export type Scope = z.infer<typeof Scope>;

export const PageParams = z.object({
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type PageParams = z.infer<typeof PageParams>;

export function pageOf<T extends z.ZodType>(item: T) {
  return z.looseObject({
    data: z.array(item),
    next_cursor: z.string().nullable(),
  });
}
export interface Page<T> {
  data: T[];
  next_cursor: string | null;
}

export const ApiErrorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    request_id: z.string().optional(),
    fields: z.record(z.string(), z.string()).optional(),
    required_scope: Scope.optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

export const Metrics = z.looseObject({
  sent: z.number().int(),
  delivered: z.number().int().nullable().describe("Null where EmailQo doesn't track it for this view"),
  opened: z.number().int(),
  clicked: z.number().int(),
  replied: z.number().int(),
  interested: z.number().int().describe("Replies the AI classified as interested"),
  bounced: z.number().int(),
  unsubscribed: z.number().int(),
  complained: z.number().int(),
  failed: z.number().int().nullable(),
  open_rate: z.number(),
  reply_rate: z.number(),
  bounce_rate: z.number(),
});
export type Metrics = z.infer<typeof Metrics>;

export const DateRange = z.object({
  from: DateOnly.optional(),
  to: DateOnly.optional(),
});

/** Returned by every endpoint that accepts `?dry_run=true`. */
export const Deleted = z.looseObject({ deleted: z.number().int() });
