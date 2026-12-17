// ============================================================================
// PROVISIONAL ROUTE TABLE
//
// Every EmailQo API path the SDK calls lives here and nowhere else. Resource
// classes, the mock server and the OpenAPI generator all read this table.
// When the real public API is finalised, update paths/methods here (and field
// names in src/schemas/*); nothing else should need to change.
// ============================================================================
import type { z } from "zod";
import type { Scope } from "./schemas/common.js";
import { Deleted } from "./schemas/common.js";
import { Account, WorkspacePage } from "./schemas/account.js";
import {
  Contact, ContactListParams, ContactPage, ContactPatch, DeleteContactsBody, UpsertContactsBody, UpsertContactsResult,
} from "./schemas/contacts.js";
import { CreateImportBody, ImportJob } from "./schemas/imports.js";
import { CreateListBody, List, ListListParams, ListPage, UpdateListBody, VerifyListBody, VerifyListResult } from "./schemas/lists.js";
import {
  ConnectLink, ConnectLinkParams, Sender, SenderHealth, SenderListParams, SenderPage, UpdateSenderBody,
  UpdateWarmupBody, WarmupStatus,
} from "./schemas/senders.js";
import {
  Campaign, CampaignInput, CampaignListParams, CampaignPage, CampaignPatch, CampaignPreview, CampaignStats,
  CampaignStatsParams, EnrollResult, LaunchBody, PreviewBody, ScheduleBody, CampaignDeleteResult, TestSendBody, TestSendResult, TestRecipients, RenderBody, RenderResult, TestSendAnyBody, RemoveTestRecipientResult, PlacementCheckBody, PlacementCheck, SeedTestBody, SeedTest } from "./schemas/campaigns.js";
import { AnalyticsOverview, AnalyticsParams } from "./schemas/analytics.js";
import { Reply, ReplyListParams, ReplyPage, ReplyThread, SendReplyBody, SendReplyResult } from "./schemas/replies.js";
import {
  AddSuppressionsBody, AddSuppressionsResult, CheckSuppressionsBody, CheckSuppressionsResult,
  RemoveSuppressionsBody, RemoveSuppressionsResult, SuppressionListParams, SuppressionPage,
} from "./schemas/suppressions.js";
import { CreateWebhookBody, CreatedWebhook, WebhookListParams, WebhookPage } from "./schemas/webhooks.js";

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

export interface RouteDef {
  method: HttpMethod;
  /** Path relative to the base URL, with `:param` placeholders. */
  path: string;
  summary: string;
  /** Scope the API requires. "read" covers every GET. */
  scope: Scope;
  query?: z.ZodType;
  body?: z.ZodType;
  response: z.ZodType;
  /** Endpoint accepts `?dry_run=true`: validate and return the would-be result, persist nothing. */
  dryRun?: boolean;
  /** Sends real email. Clients must obtain explicit user consent first. */
  sendsEmail?: boolean;
}

const r = <T extends RouteDef>(d: T) => d;

export const routes = {
  // account
  "account.get": r({ method: "GET", path: "/me", summary: "Workspace (own or agency client), plan, limits and key scopes", scope: "read", response: Account }),
  "workspaces.list": r({ method: "GET", path: "/workspaces", summary: "Workspaces this key can act on (agency keys: all of them)", scope: "read", response: WorkspacePage }),

  // contacts (each contact belongs to exactly one list)
  "contacts.list": r({ method: "GET", path: "/contacts", summary: "List or search contacts", scope: "read", query: ContactListParams, response: ContactPage }),
  "contacts.get": r({ method: "GET", path: "/contacts/:id", summary: "Get a contact", scope: "read", response: Contact }),
  "contacts.upsert": r({ method: "POST", path: "/contacts/upsert", summary: "Create or update up to 100 contacts in a list, matched on email", scope: "contacts:write", body: UpsertContactsBody, response: UpsertContactsResult, dryRun: true }),
  "contacts.update": r({ method: "PATCH", path: "/contacts/:id", summary: "Update one contact", scope: "contacts:write", body: ContactPatch, response: Contact, dryRun: true }),
  "contacts.delete": r({ method: "POST", path: "/contacts/delete", summary: "Delete contacts by id", scope: "contacts:write", body: DeleteContactsBody, response: Deleted, dryRun: true }),

  // imports
  "imports.create": r({ method: "POST", path: "/imports", summary: "Start an async bulk import into a list (rows or CSV URL)", scope: "contacts:write", body: CreateImportBody, response: ImportJob, dryRun: true }),
  "imports.get": r({ method: "GET", path: "/imports/:id", summary: "Import job status and counts", scope: "read", response: ImportJob }),

  // lists
  "lists.list": r({ method: "GET", path: "/lists", summary: "List contact lists", scope: "read", query: ListListParams, response: ListPage }),
  "lists.get": r({ method: "GET", path: "/lists/:id", summary: "Get a list", scope: "read", response: List }),
  "lists.create": r({ method: "POST", path: "/lists", summary: "Create a list", scope: "contacts:write", body: CreateListBody, response: List, dryRun: true }),
  "lists.update": r({ method: "PATCH", path: "/lists/:id", summary: "Rename a list or set its consent flag", scope: "contacts:write", body: UpdateListBody, response: List, dryRun: true }),
  "lists.verify": r({ method: "POST", path: "/lists/:id/verify", summary: "Verify the list's email addresses (about 40 seconds of checks per call; continue with next_offset)", scope: "contacts:write", body: VerifyListBody, response: VerifyListResult }),
  "lists.delete": r({ method: "DELETE", path: "/lists/:id", summary: "Delete a list and its contacts", scope: "contacts:write", response: Deleted, dryRun: true }),

  // senders + warm-up
  "senders.list": r({ method: "GET", path: "/senders", summary: "List senders with caps, ramp and warm-up state", scope: "read", query: SenderListParams, response: SenderPage }),
  "senders.get": r({ method: "GET", path: "/senders/:id", summary: "Get a sender", scope: "read", response: Sender }),
  "senders.update": r({ method: "PATCH", path: "/senders/:id", summary: "Update a sender's cap, pace, ramp, name or active flag", scope: "deliverability:write", body: UpdateSenderBody, response: Sender, dryRun: true }),
  "senders.health": r({ method: "GET", path: "/senders/:id/health", summary: "Connection state, DNS auth and bounce rate", scope: "read", response: SenderHealth }),
  "senders.connectLink": r({ method: "GET", path: "/senders/connect-link", summary: "Dashboard URL for connecting a new sender (no credentials via API)", scope: "read", query: ConnectLinkParams, response: ConnectLink }),
  "warmup.get": r({ method: "GET", path: "/senders/:id/warmup", summary: "Warm-up status and history", scope: "read", response: WarmupStatus }),
  "warmup.update": r({ method: "PATCH", path: "/senders/:id/warmup", summary: "Turn warm-up on or off, or change its pace", scope: "deliverability:write", body: UpdateWarmupBody, response: WarmupStatus, dryRun: true }),

  // campaigns (sequences)
  "campaigns.list": r({ method: "GET", path: "/campaigns", summary: "List campaigns", scope: "read", query: CampaignListParams, response: CampaignPage }),
  "campaigns.get": r({ method: "GET", path: "/campaigns/:id", summary: "Get a campaign", scope: "read", response: Campaign }),
  "campaigns.create": r({ method: "POST", path: "/campaigns", summary: "Create a campaign (always as draft)", scope: "campaigns:write", body: CampaignInput, response: Campaign, dryRun: true }),
  "campaigns.update": r({ method: "PATCH", path: "/campaigns/:id", summary: "Update a draft or paused campaign", scope: "campaigns:write", body: CampaignPatch, response: Campaign, dryRun: true }),
  "campaigns.duplicate": r({ method: "POST", path: "/campaigns/:id/duplicate", summary: "Copy a campaign as a new draft", scope: "campaigns:write", response: Campaign, dryRun: true }),
  "campaigns.delete": r({ method: "DELETE", path: "/campaigns/:id", summary: "Permanently delete a draft, completed or archived campaign with its leads, history and stats", scope: "campaigns:write", response: CampaignDeleteResult, dryRun: true }),
  "campaigns.archive": r({ method: "POST", path: "/campaigns/:id/archive", summary: "Archive a campaign that is not active", scope: "campaigns:write", response: Campaign, dryRun: true }),
  "campaigns.unarchive": r({ method: "POST", path: "/campaigns/:id/unarchive", summary: "Restore an archived campaign", scope: "campaigns:write", response: Campaign, dryRun: true }),
  "campaigns.preview": r({ method: "POST", path: "/campaigns/:id/preview", summary: "Render emails and run launch checks; returns a preview_id", scope: "read", body: PreviewBody, response: CampaignPreview }),
  "campaigns.testRecipients": r({ method: "GET", path: "/test-recipients", summary: "Addresses a test email may go to", scope: "read", response: TestRecipients }),
  "campaigns.placementCheck": r({ method: "POST", path: "/placement-check", summary: "Inbox placement check for a campaign or draft: risk level, factors with reasons and fixes, measured warm-up counts", scope: "read", body: PlacementCheckBody, response: PlacementCheck }),
  "campaigns.seedTest": r({ method: "POST", path: "/placement-tests", summary: "Seed test: send email 1 to your own connected inboxes and track where it lands", scope: "campaigns:send", body: SeedTestBody, response: SeedTest }),
  "campaigns.getSeedTest": r({ method: "GET", path: "/placement-tests/:id", summary: "Where each seed test copy landed: inbox, Promotions, spam, still arriving", scope: "read", response: SeedTest }),
  "campaigns.render": r({ method: "POST", path: "/render", summary: "Render every email of a campaign or draft as the inbox shows it, with a 24-hour preview link", scope: "read", body: RenderBody, response: RenderResult }),
  "campaigns.testSendAny": r({ method: "POST", path: "/test-send", summary: "Send one step of a campaign or draft as a test email ([Test] subject; 30 a day)", scope: "campaigns:send", body: TestSendAnyBody, response: TestSendResult }),
  "campaigns.removeTestRecipient": r({ method: "DELETE", path: "/test-recipients/:email", summary: "Stop treating an address as an approved test recipient", scope: "campaigns:send", response: RemoveTestRecipientResult }),
  "campaigns.testSend": r({ method: "POST", path: "/campaigns/:id/test-send", summary: "Send one step to one of your own addresses as a test (rendered for a real lead; enrolls nobody)", scope: "campaigns:send", body: TestSendBody, response: TestSendResult }),
  "campaigns.launch": r({ method: "POST", path: "/campaigns/:id/launch", summary: "Enroll leads and start sending now. Requires a fresh preview_id.", scope: "campaigns:send", body: LaunchBody, response: Campaign, sendsEmail: true }),
  "campaigns.schedule": r({ method: "POST", path: "/campaigns/:id/schedule", summary: "Launch at a set time. Requires a fresh preview_id.", scope: "campaigns:send", body: ScheduleBody, response: Campaign, sendsEmail: true }),
  "campaigns.unschedule": r({ method: "POST", path: "/campaigns/:id/unschedule", summary: "Cancel a scheduled launch (back to draft)", scope: "campaigns:write", response: Campaign, dryRun: true }),
  "campaigns.enroll": r({ method: "POST", path: "/campaigns/:id/enroll", summary: "Enroll contacts added to an active campaign's lists since launch (they start receiving email). Requires an Idempotency-Key.", scope: "campaigns:write", response: EnrollResult, dryRun: true, sendsEmail: true }),
  "campaigns.pause": r({ method: "POST", path: "/campaigns/:id/pause", summary: "Pause sending", scope: "campaigns:write", response: Campaign, dryRun: true }),
  "campaigns.resume": r({ method: "POST", path: "/campaigns/:id/resume", summary: "Resume a paused campaign", scope: "campaigns:send", response: Campaign, sendsEmail: true }),
  "campaigns.stats": r({ method: "GET", path: "/campaigns/:id/stats", summary: "Campaign metrics, optionally by day, step or A/B variant", scope: "read", query: CampaignStatsParams, response: CampaignStats }),

  // analytics
  "analytics.overview": r({ method: "GET", path: "/analytics", summary: "Workspace metrics for a date range", scope: "read", query: AnalyticsParams, response: AnalyticsOverview }),

  // replies (one per lead per campaign)
  "replies.list": r({ method: "GET", path: "/replies", summary: "List or search replies with AI classification", scope: "read", query: ReplyListParams, response: ReplyPage }),
  "replies.get": r({ method: "GET", path: "/replies/:id", summary: "Reply with its thread", scope: "read", response: ReplyThread }),
  "replies.classify": r({ method: "POST", path: "/replies/:id/classify", summary: "Re-run AI classification for a reply", scope: "campaigns:write", response: Reply }),
  "replies.dismiss": r({ method: "POST", path: "/replies/:id/dismiss", summary: "Remove a reply from the inbox", scope: "campaigns:write", response: Reply, dryRun: true }),
  "replies.send": r({ method: "POST", path: "/replies/:id/send", summary: "Send a reply to the lead", scope: "campaigns:send", body: SendReplyBody, response: SendReplyResult, dryRun: true, sendsEmail: true }),

  // suppressions
  "suppressions.list": r({ method: "GET", path: "/suppressions", summary: "List suppressed emails", scope: "read", query: SuppressionListParams, response: SuppressionPage }),
  "suppressions.add": r({ method: "POST", path: "/suppressions", summary: "Suppress emails", scope: "contacts:write", body: AddSuppressionsBody, response: AddSuppressionsResult, dryRun: true }),
  "suppressions.remove": r({ method: "POST", path: "/suppressions/remove", summary: "Remove suppressions", scope: "contacts:write", body: RemoveSuppressionsBody, response: RemoveSuppressionsResult, dryRun: true }),
  "suppressions.check": r({ method: "POST", path: "/suppressions/check", summary: "Check whether emails are suppressed", scope: "read", body: CheckSuppressionsBody, response: CheckSuppressionsResult }),

  // webhooks
  "webhooks.list": r({ method: "GET", path: "/webhooks", summary: "List webhook subscriptions", scope: "read", query: WebhookListParams, response: WebhookPage }),
  "webhooks.create": r({ method: "POST", path: "/webhooks", summary: "Subscribe a URL to events (REST-hook compatible)", scope: "webhooks:manage", body: CreateWebhookBody, response: CreatedWebhook }),
  "webhooks.delete": r({ method: "DELETE", path: "/webhooks/:id", summary: "Unsubscribe", scope: "webhooks:manage", response: Deleted }),
} as const satisfies Record<string, RouteDef>;

export type RouteKey = keyof typeof routes;

/** Fill `:param` placeholders. Values are URI-encoded. */
export function buildPath(path: string, params: Record<string, string> = {}): string {
  return path.replace(/:([a-zA-Z_]+)/g, (_, name: string) => {
    const v = params[name];
    if (v === undefined || v === "") throw new Error(`missing path parameter "${name}" for ${path}`);
    return encodeURIComponent(v);
  });
}
