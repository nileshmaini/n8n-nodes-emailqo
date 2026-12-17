// PROVISIONAL. An API key belongs to exactly one workspace: the account's own
// workspace (client_id null) or one of an agency's client workspaces.
import { z } from "zod";
import { Id, Scope, Timestamp } from "./common.js";

export const Account = z.looseObject({
  id: Id.describe("Workspace id"),
  name: z.string(),
  client_id: Id.nullable().describe("The client workspace this request acts on; null = the account's own workspace"),
  agency_key: z.boolean().optional().describe("True when the key can switch between all of the account's workspaces"),
  plan: z.string(),
  scopes: z.array(Scope).describe("Scopes granted to the API key or OAuth token making the request"),
  limits: z.looseObject({
    contacts_max: z.number().int().nullable(),
    senders_max: z.number().int().nullable(),
    campaigns_max: z.number().int().nullable(),
  }),
  usage: z.looseObject({
    contacts_total: z.number().int(),
    emails_sent_today: z.number().int(),
    sender_daily_capacity: z.number().int().describe("Sum of effective daily limits across active senders"),
  }),
  created_at: Timestamp,
});
export type Account = z.infer<typeof Account>;

export const Workspace = z.looseObject({
  id: z.string().describe('"own", or the client id. Pass it as the workspace option / EmailQo-Workspace header.'),
  client_id: Id.nullable(),
  name: z.string(),
});
export type Workspace = z.infer<typeof Workspace>;
export const WorkspacePage = z.looseObject({ data: z.array(Workspace), next_cursor: z.string().nullable() });
