// PROVISIONAL. Mirrors sender_accounts: AWS SES identities, SMTP, and
// Gmail/Microsoft OAuth accounts, with ramp-up and built-in warm-up.
import { z } from "zod";
import { DateOnly, Id, PageParams, Timestamp, pageOf } from "./common.js";

export const SenderType = z.enum(["aws", "smtp", "google_oauth", "microsoft_oauth", "resend"]);
export const Pace = z.enum(["slower", "standard", "faster"]);

export const Sender = z.looseObject({
  id: Id,
  from_email: z.string(),
  from_name: z.string().nullable(),
  reply_to: z.string().nullable().optional().describe("Default Reply-To for this sender's campaigns; null = its own address"),
  provider: SenderType,
  is_active: z.boolean(),
  needs_reconnect: z.boolean(),
  daily_limit: z.number().int().describe("Configured cap"),
  effective_daily_limit: z.number().int().describe("Cap actually applied today (lower while ramping up)"),
  sent_today: z.number().int(),
  send_pace: Pace,
  ramp: z.looseObject({ enabled: z.boolean(), pace: Pace, day: z.number().int().nullable() }),
  warmup: z.looseObject({
    enabled: z.boolean(),
    day: z.number().int(),
    pace: Pace,
    daily_volume: z.number().int(),
    available: z.boolean().describe("False for Gmail-connected senders, where warm-up is not offered"),
  }),
  last_send_error: z.string().nullable(),
  signature: z.looseObject({
    title: z.string().nullable(), company: z.string().nullable(), phone: z.string().nullable(), logo_url: z.string().nullable(),
  }).optional().describe("Signed under \"Best,\" and the from name in every email this account sends, for campaigns created with per-sender signatures"),
  created_at: Timestamp,
});
export type Sender = z.infer<typeof Sender>;
export const SenderPage = pageOf(Sender);
export const SenderListParams = PageParams;

export const UpdateSenderBody = z.object({
  daily_limit: z.number().int().min(1).max(50000).optional(),
  is_active: z.boolean().optional(),
  from_name: z.string().max(200).optional(),
  send_pace: Pace.optional(),
  ramp_enabled: z.boolean().optional(),
  ramp_pace: Pace.optional(),
  reply_to: z.string().max(254).nullable().optional().describe("Default Reply-To for this sender; null clears it. Must be a connected inbox, one of your sending addresses, or on a domain you send from"),
  sig_title: z.string().max(100).nullable().optional().describe("Signature: job title. Blank or null removes it"),
  sig_company: z.string().max(100).nullable().optional().describe("Signature: company name. Blank or null removes it"),
  sig_phone: z.string().max(40).nullable().optional().describe("Signature: phone number. Blank or null removes it"),
  sig_logo_url: z.string().max(500).nullable().optional().describe("Signature: logo image link, https only. Blank or null removes it"),
});
export type UpdateSenderBody = z.infer<typeof UpdateSenderBody>;

const DnsResult = z.enum(["pass", "fail", "missing"]);
export const SenderHealth = z.looseObject({
  sender_id: Id,
  needs_reconnect: z.boolean(),
  consecutive_auth_failures: z.number().int(),
  last_send_error: z.string().nullable(),
  bounce_rate_7d: z.number(),
  dns: z.looseObject({ spf: DnsResult, dkim: DnsResult, dmarc: DnsResult }).nullable().describe("Null for OAuth senders"),
  issues: z.array(z.object({ code: z.string(), message: z.string() })),
});
export type SenderHealth = z.infer<typeof SenderHealth>;

export const ConnectLinkParams = z.object({ provider: SenderType.optional() });
export const ConnectLink = z.looseObject({ url: z.url(), expires_at: Timestamp });
export type ConnectLink = z.infer<typeof ConnectLink>;

export const WarmupStatus = z.looseObject({
  sender_id: Id,
  enabled: z.boolean(),
  available: z.boolean(),
  day: z.number().int(),
  pace: Pace,
  daily_volume: z.number().int(),
  history: z.array(
    z.looseObject({ date: DateOnly, sent: z.number().int(), opened: z.number().int(), replied: z.number().int() }),
  ),
});
export type WarmupStatus = z.infer<typeof WarmupStatus>;

export const UpdateWarmupBody = z.object({
  enabled: z.boolean().optional(),
  pace: Pace.optional(),
});
export type UpdateWarmupBody = z.infer<typeof UpdateWarmupBody>;
