// PROVISIONAL. A contact belongs to exactly one list (as in the app: the same
// person on two lists is two contacts). Upserts match on (list_id, email).
import { z } from "zod";
import { Id, PageParams, Timestamp, pageOf } from "./common.js";

export const ContactStatus = z.enum(["active", "bounced", "complained", "unsubscribed"]);
export const EmailStatus = z.enum(["unverified", "valid", "risky", "invalid"]);

export const Contact = z.looseObject({
  id: Id,
  list_id: Id,
  email: z.string(),
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
  company: z.string().nullable(),
  custom_fields: z.record(z.string(), z.string()).describe("Merge fields such as title, country, phone"),
  status: ContactStatus,
  email_status: EmailStatus,
  created_at: Timestamp,
  updated_at: Timestamp.nullable(),
});
export type Contact = z.infer<typeof Contact>;
export const ContactPage = pageOf(Contact);

export const ContactInput = z.object({
  email: z.email(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  company: z.string().optional(),
  custom_fields: z.record(z.string(), z.string()).optional(),
});
export type ContactInput = z.infer<typeof ContactInput>;

export const ContactPatch = ContactInput.omit({ email: true }).partial();
export type ContactPatch = z.infer<typeof ContactPatch>;

export const ContactListParams = PageParams.extend({
  query: z.string().optional().describe("Matches email, name or company"),
  email: z.string().optional().describe("Exact email (may match one contact per list)"),
  list_id: Id.optional(),
  status: ContactStatus.optional(),
});
export type ContactListParams = z.infer<typeof ContactListParams>;

export const UpsertContactsBody = z.object({
  list_id: Id,
  contacts: z.array(ContactInput).min(1).max(100),
});
export type UpsertContactsBody = z.infer<typeof UpsertContactsBody>;

export const UpsertContactsResult = z.looseObject({
  created: z.number().int(),
  updated: z.number().int(),
  contacts: z.array(Contact),
  skipped: z.array(z.object({ email: z.string(), reason: z.string() })),
});
export type UpsertContactsResult = z.infer<typeof UpsertContactsResult>;

export const DeleteContactsBody = z.object({ ids: z.array(Id).min(1).max(500) });
