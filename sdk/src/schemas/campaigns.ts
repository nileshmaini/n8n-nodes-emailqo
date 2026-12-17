// PROVISIONAL. Mirrors `sequences` / `sequence_steps`: leads come from lists
// (list_id + extra_list_ids) and are enrolled when the campaign launches.
import { z } from "zod";
import { DateRange, Id, Metrics, PageParams, Timestamp, pageOf } from "./common.js";

export const CampaignStatus = z.enum(["draft", "scheduled", "active", "paused", "completed", "archived"]);
export type CampaignStatus = z.infer<typeof CampaignStatus>;

export const Weekday = z.enum(["sun", "mon", "tue", "wed", "thu", "fri", "sat"]);

export const AbVariant = z.object({
  subject: z.string().min(1).max(300),
  body_text: z.string().min(1).max(20000),
  body_html: z.string().max(100000).optional(),
  from_name: z.string().max(200).optional().describe("Different sender name for variant B"),
});
/** Variant B as written through the API: plain text only (EmailQo formats it). */
export const AbVariantInput = AbVariant.omit({ body_html: true });

export const StepInput = z.object({
  delay_days: z.number().int().min(0).max(60).describe("Days after the previous step; 0 for step 1"),
  subject: z.string().max(300).describe("Merge fields allowed, e.g. {{first_name}}; empty subject on a follow-up replies in the same thread"),
  body_text: z.string().min(1).max(20000).describe("Plain text. EmailQo turns line breaks into paragraphs, links URLs, and adds a sign-off with the sender's name unless the body already ends with one."),
  preview_text: z.string().max(200).optional(),
  send_condition: z.enum(["all", "non_openers", "non_clickers"]).optional().describe("non_openers / non_clickers: only leads who didn't open / click an earlier step"),
  thread_mode: z.enum(["continue", "new"]).optional().describe("Reply in the same thread (default; the subject becomes \"Re: <step 1 subject>\") or start a new one"),
  ab_test: AbVariantInput.optional().describe("Variant B for an A/B test; leads are split between A and B"),
});
export type StepInput = z.infer<typeof StepInput>;

export const Schedule = z.object({
  timezone: z.string().describe("IANA zone, e.g. America/Chicago"),
  days: z.array(Weekday).min(1),
  window_start_hour: z.number().int().min(0).max(23),
  window_end_hour: z.number().int().min(1).max(24),
  smart_send_time: z.boolean().optional().describe("Send in each lead's own business hours when their location is known"),
});

export const CampaignOptions = z.object({
  exclude_active_elsewhere: z.boolean().optional().describe("Skip leads already active in another campaign (default true)"),
  send_mode: z.enum(["paced", "bulk"]).optional().describe("bulk: send as fast as Amazon SES or Resend allows (other senders stay paced)"),
  track_opens: z.boolean().optional().describe("Add a hidden open-tracking image (default true). Off can help cold email reach the main inbox"),
  track_clicks: z.boolean().optional().describe("Send links through emailqo.com to count clicks (default true). Off: links go straight to their real address"),
});

export const CampaignInput = z.object({
  name: z.string().min(1).max(200),
  list_id: Id.describe("Main list of leads"),
  extra_list_ids: z.array(Id).optional(),
  sender_ids: z.array(Id).optional().describe("Senders to rotate; omit to rotate across all active senders"),
  reply_to: z.string().max(254).nullable().optional().describe("Where replies go. Omit or null: the sending address (or the sender's own Reply-To). Must be a connected inbox, one of your sending addresses, or on a domain you send from"),
  steps: z.array(StepInput).min(1).max(10),
  schedule: Schedule,
  options: CampaignOptions.optional(),
});
export type CampaignInput = z.infer<typeof CampaignInput>;
export const CampaignPatch = CampaignInput.partial();
export type CampaignPatch = z.infer<typeof CampaignPatch>;

export const Campaign = z.looseObject({
  id: Id,
  name: z.string(),
  status: CampaignStatus,
  list_id: Id.nullable(),
  extra_list_ids: z.array(Id),
  sender_ids: z.array(Id).describe("Empty = all active senders"),
  reply_to: z.string().nullable().optional().describe("Campaign Reply-To; null = the sending address"),
  steps: z.array(
    z.looseObject({
      id: Id,
      step_number: z.number().int(),
      delay_days: z.number().int(),
      subject: z.string(),
      body_text: z.string(),
      body_html: z.string().nullable(),
      preview_text: z.string(),
      send_condition: z.enum(["all", "non_openers", "non_clickers"]),
      thread_mode: z.enum(["continue", "new"]),
      ab_test: AbVariant.loose().nullable(),
    }),
  ),
  schedule: Schedule.loose(),
  options: z.looseObject({ exclude_active_elsewhere: z.boolean(), send_mode: z.enum(["paced", "bulk"]), track_opens: z.boolean().optional(), track_clicks: z.boolean().optional() }),
  scheduled_at: Timestamp.nullable(),
  lead_count: z.number().int().describe("Leads enrolled so far"),
  auto_pause_reason: z.string().nullable().describe("Why EmailQo paused it automatically (e.g. bounce rate)"),
  created_at: Timestamp,
  updated_at: Timestamp.nullable(),
});
export type Campaign = z.infer<typeof Campaign>;
export const CampaignPage = pageOf(Campaign);

export const CampaignListParams = PageParams.extend({ status: CampaignStatus.optional() });

export const PreviewBody = z.object({
  contact_id: Id.optional().describe("Render samples for this contact; defaults to the first eligible lead"),
});

export const LaunchWarning = z.looseObject({
  code: z.string(),
  message: z.string(),
  severity: z.enum(["info", "warning", "blocking"]),
});

export const CampaignPreview = z.looseObject({
  preview_id: Id,
  campaign_id: Id,
  expires_at: Timestamp,
  campaign_updated_at: Timestamp.describe("Launch is rejected if the campaign changed after this"),
  recipients: z.looseObject({
    in_lists: z.number().int(),
    sendable: z.number().int().describe("Would be enrolled now"),
    invalid: z.number().int().describe("Skipped unless include_invalid"),
    risky: z.number().int(),
    unverified: z.number().int(),
    not_active: z.number().int().describe("Unsubscribed, bounced or complained"),
    suppressed: z.number().int(),
    active_elsewhere: z.number().int().describe("Skipped because they're active in another campaign"),
    already_enrolled: z.number().int(),
  }),
  capacity: z.looseObject({
    senders: z.number().int(),
    sender_daily_capacity: z.number().int(),
    estimated_days_for_first_step: z.number().int().nullable(),
  }),
  first_send_at: Timestamp.nullable(),
  samples: z.array(
    z.looseObject({
      step: z.number().int(),
      variant: z.enum(["A", "B"]),
      contact_email: z.string(),
      from_name: z.string().optional(),
      from_email: z.string().optional(),
      subject: z.string(),
      preview_text: z.string().optional(),
      body: z.string(),
      html: z.string().optional().describe("The HTML the recipient's inbox shows (links, paragraphs, unsubscribe line); tracking left out"),
    }),
  ),
  warnings: z.array(LaunchWarning),
  can_launch: z.boolean(),
});
export type CampaignPreview = z.infer<typeof CampaignPreview>;

export const TestSendBody = z.object({
  to: z.string().describe("Where the test goes. Only your own addresses are accepted: your login email, active team members, or one of your sending addresses."),
  step: z.number().int().min(1).optional().describe("Which step to send (default 1)"),
  variant: z.enum(["A", "B"]).optional().describe("A/B variant (default A)"),
  contact_id: Id.optional().describe("Render merge fields for this lead of the campaign's lists; defaults to the first one"),
  sender_id: Id.optional().describe("Send from this sender of the campaign; defaults to the first active one"),
});
export type TestSendBody = z.infer<typeof TestSendBody>;

export const TestSendResult = z.looseObject({
  sent_to: z.string(),
  from: z.string(),
  subject: z.string(),
  step: z.number().int(),
  variant: z.enum(["A", "B"]),
  rendered_for: z.string().describe("The lead whose details filled the merge fields"),
  sample_values: z.boolean().optional().describe("True when no lead was available and sample values were used"),
  recipient: z.enum(["own", "approved", "approved_now"]).optional(),
  message_id: z.string(),
  sent_at: Timestamp,
});
export type TestSendResult = z.infer<typeof TestSendResult>;

export const TestRecipients = z.looseObject({
  own: z.array(z.string()).optional().describe("Login email, active team members and sending addresses"),
  approved: z.array(z.string()).optional().describe("Other addresses approved once for test emails"),
  addresses: z.array(z.string()).describe("Every address a test may go to without asking: own and approved"),
});
export type TestRecipients = z.infer<typeof TestRecipients>;

export const DraftInput = z.object({
  name: z.string().max(200).optional(),
  steps: z.array(StepInput).min(1).max(10),
  list_id: Id.optional().describe("Fill merge fields from this list's first lead; omit for sample values"),
  extra_list_ids: z.array(Id).optional(),
  sender_ids: z.array(Id).optional(),
  sender_id: Id.optional(),
  options: z.object({ track_opens: z.boolean().optional(), track_clicks: z.boolean().optional() }).optional(),
}).describe("A campaign not saved yet (same step shape as create_campaign)");
export type DraftInput = z.infer<typeof DraftInput>;

export const PlacementCheckBody = z.object({ campaign_id: Id.optional(), draft: DraftInput.optional() });
export type PlacementCheckBody = z.infer<typeof PlacementCheckBody>;

export const PlacementFactor = z.looseObject({
  key: z.string(),
  group: z.enum(["sender", "domain", "list", "content", "tracking", "measured"]),
  status: z.enum(["pass", "warn", "fail", "unknown"]).describe("unknown: couldn't be checked, never counted as a pass"),
  title: z.string(),
  detail: z.string(),
  fix: z.looseObject({ action: z.string(), label: z.string(), params: z.record(z.string(), z.unknown()).optional() }).optional(),
});
export const PlacementCheck = z.looseObject({
  risk: z.enum(["low", "medium", "high"]),
  summary: z.string(),
  factors: z.array(PlacementFactor),
  measured: z.array(z.looseObject({ provider: z.string(), inbox: z.number().int(), promotions: z.number().int(), spam: z.number().int(), total: z.number().int() })).describe("Where warm-up mail landed in the last 7 days, per mailbox provider. Real counts"),
  checked_at: Timestamp,
});
export type PlacementCheck = z.infer<typeof PlacementCheck>;

export const RenderedEmail = z.looseObject({
  step: z.number().int(),
  variant: z.enum(["A", "B"]),
  from_name: z.string(),
  from_email: z.string(),
  subject: z.string(),
  preview_text: z.string(),
  text: z.string(),
  html: z.string().describe("What the inbox shows: paragraphs, links, sign-off and unsubscribe line; no tracking"),
  lead_email: z.string(),
  sample_values: z.boolean(),
});
export type RenderedEmail = z.infer<typeof RenderedEmail>;

export const RenderBody = z.object({
  campaign_id: Id.optional(),
  draft: DraftInput.optional(),
  contact_id: Id.optional(),
  sender_id: Id.optional(),
  all_senders: z.boolean().optional().describe("Also render email 1 once for each other sender of the campaign or draft, to check every signature"),
});
export type RenderBody = z.infer<typeof RenderBody>;

export const RenderResult = z.looseObject({
  emails: z.array(RenderedEmail),
  preview_url: z.string().describe("emailqo.com page with the same cards; works without login for 24 hours"),
  preview_expires_at: Timestamp,
  sample_values: z.boolean(),
  note: z.string().optional(),
});
export type RenderResult = z.infer<typeof RenderResult>;

export const TestSendAnyBody = TestSendBody.extend({
  to: z.string().describe("Any address. Own and approved addresses send at once; others need approve_recipient"),
  campaign_id: Id.optional(),
  draft: DraftInput.optional(),
  approve_recipient: z.boolean().optional().describe("Save a new address as an approved test recipient, then send. Only after the user approved it"),
});
export type TestSendAnyBody = z.infer<typeof TestSendAnyBody>;

export const RemoveTestRecipientResult = z.looseObject({ removed: z.boolean() });

export const LaunchBody = z.object({
  preview_id: Id,
  include_invalid: z.boolean().optional().describe("Also send to contacts whose email_status is invalid (not recommended)"),
});
export const ScheduleBody = z.object({ preview_id: Id, scheduled_at: Timestamp });

export const CampaignDeleteResult = z.looseObject({
  id: Id,
  name: z.string(),
  status: CampaignStatus,
  deleted: z.boolean().describe("False for a dry run"),
  leads: z.number().int().describe("Enrolled leads deleted with it (contacts and lists stay)"),
  emails_sent: z.number().int(),
  replies: z.number().int(),
});
export type CampaignDeleteResult = z.infer<typeof CampaignDeleteResult>;

export const EnrollResult = z.looseObject({
  enrolled: z.number().int(),
  skipped_invalid: z.number().int(),
  skipped_active_elsewhere: z.number().int(),
});
export type EnrollResult = z.infer<typeof EnrollResult>;

// The live API counts one campaign's stats per lead, all-time, with an optional
// A/B split. Date ranges and day/step breakdowns are rejected with 422
// not_supported_yet; use analytics.overview for a date range.
export const StatsGroupBy = z.enum(["variant"]);
export const CampaignStatsParams = z.object({ group_by: StatsGroupBy.optional().describe("Split the numbers by A/B variant. Breakdowns by day or step are not available yet; for a date range use GET /v1/analytics.") });
export type CampaignStatsParams = z.infer<typeof CampaignStatsParams>;

export const CampaignStats = z.looseObject({
  campaign_id: Id,
  totals: Metrics,
  breakdown: z.array(z.looseObject({ key: z.string(), metrics: Metrics })).nullable(),
});
export type CampaignStats = z.infer<typeof CampaignStats>;

export const SeedTestBody = z.object({ campaign_id: Id.optional(), draft: DraftInput.optional(), sender_id: Id.optional() });
export type SeedTestBody = z.infer<typeof SeedTestBody>;
export const SeedTest = z.looseObject({
  id: Id,
  campaign_id: Id.nullable(),
  subject: z.string(),
  from: z.string(),
  sent_at: Timestamp,
  done: z.boolean().describe("False while some copies are still arriving; read it again in a minute"),
  summary: z.string(),
  results: z.array(z.looseObject({
    email: z.string(), provider: z.string(),
    status: z.enum(["pending", "inbox", "promotions", "spam", "not_found", "failed"]),
    error: z.string().optional(),
  })),
});
export type SeedTest = z.infer<typeof SeedTest>;
