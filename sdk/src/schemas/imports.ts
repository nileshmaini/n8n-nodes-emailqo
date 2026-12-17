// PROVISIONAL
import { z } from "zod";
import { Id, Timestamp } from "./common.js";
import { ContactInput } from "./contacts.js";

export const ImportSource = z.discriminatedUnion("type", [
  z.object({ type: z.literal("rows"), rows: z.array(ContactInput).min(1).max(500) }),
  z.object({
    type: z.literal("url"),
    url: z.url().describe("CSV file. The API fetches it server-side."),
  }),
]);
export type ImportSource = z.infer<typeof ImportSource>;

export const CreateImportBody = z.object({
  list_id: Id,
  source: ImportSource,
  dedupe: z.enum(["update", "skip"]).default("update").optional().describe("What to do when the email is already in this list"),
  field_map: z
    .record(z.string(), z.string())
    .optional()
    .describe("CSV header -> field (email, first_name, last_name, company, or custom.<name>)"),
});
export type CreateImportBody = z.infer<typeof CreateImportBody>;

export const ImportJob = z.looseObject({
  id: Id,
  status: z.enum(["queued", "processing", "completed", "failed"]),
  list_id: Id,
  counts: z.looseObject({
    total: z.number().int(),
    created: z.number().int(),
    updated: z.number().int(),
    skipped: z.number().int(),
    invalid: z.number().int(),
  }),
  errors: z
    .array(z.object({ row: z.number().int(), email: z.string().nullable(), reason: z.string() }))
    .describe("First 50 row-level problems"),
  failure_reason: z.string().nullable(),
  created_at: Timestamp,
  completed_at: Timestamp.nullable(),
});
export type ImportJob = z.infer<typeof ImportJob>;
