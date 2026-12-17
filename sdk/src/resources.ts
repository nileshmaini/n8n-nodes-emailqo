import { iteratePages, type Core, type RequestOptions } from "./core.js";
import type { ContactInput, ContactListParams, ContactPatch } from "./schemas/contacts.js";
import type { CreateImportBody } from "./schemas/imports.js";
import type { CreateListBody } from "./schemas/lists.js";
import type { UpdateSenderBody, UpdateWarmupBody } from "./schemas/senders.js";
import type { CampaignInput, CampaignPatch, CampaignStatsParams, CampaignStatus } from "./schemas/campaigns.js";
import type { AnalyticsParams } from "./schemas/analytics.js";
import type { ReplyListParams, SendReplyBody } from "./schemas/replies.js";
import type { CreateWebhookBody } from "./schemas/webhooks.js";
import type { PageParams } from "./schemas/common.js";
import { sleep } from "./runtime.js";

abstract class Resource {
  constructor(protected readonly core: Core) {}
}

export class AccountResource extends Resource {
  get() {
    return this.core.call("account.get");
  }
}

export class WorkspacesResource extends Resource {
  list() {
    return this.core.call("workspaces.list");
  }
}

export class ContactsResource extends Resource {
  list(params: ContactListParams = {}) {
    return this.core.call("contacts.list", { query: params });
  }
  iterate(params: Omit<ContactListParams, "cursor"> = {}) {
    return iteratePages((p) => this.list(p), params);
  }
  get(id: string) {
    return this.core.call("contacts.get", { params: { id } });
  }
  /** A person can be on several lists, so this may return several contacts. */
  async findByEmail(email: string, listId?: string) {
    return (await this.list({ email: email.toLowerCase(), list_id: listId, limit: 100 })).data;
  }
  /** Create or update by email within one list. Up to 100 per call. */
  upsert(listId: string, contacts: ContactInput | ContactInput[], options?: RequestOptions) {
    return this.core.call("contacts.upsert", {
      body: { list_id: listId, contacts: Array.isArray(contacts) ? contacts : [contacts] },
      options,
    });
  }
  update(id: string, patch: ContactPatch, options?: RequestOptions) {
    return this.core.call("contacts.update", { params: { id }, body: patch, options });
  }
  delete(ids: string[], options?: RequestOptions) {
    return this.core.call("contacts.delete", { body: { ids }, options });
  }
  /** Bulk import (async). Poll `imports.get(job.id)` or use `imports.wait`. */
  import(body: CreateImportBody, options?: RequestOptions) {
    return this.core.call("imports.create", { body, options });
  }
}

export class ImportsResource extends Resource {
  get(id: string) {
    return this.core.call("imports.get", { params: { id } });
  }
  /** Poll until the job completes or fails. */
  async wait(id: string, { intervalMs = 2000, timeoutMs = 10 * 60_000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const job = await this.get(id);
      if (job.status === "completed" || job.status === "failed") return job;
      if (Date.now() + intervalMs > deadline) throw new Error(`Import ${id} still ${job.status} after ${timeoutMs} ms`);
      await sleep(intervalMs);
    }
  }
}

export class ListsResource extends Resource {
  list(params: PageParams = {}) {
    return this.core.call("lists.list", { query: params });
  }
  iterate(params: Omit<PageParams, "cursor"> = {}) {
    return iteratePages((p) => this.list(p), params);
  }
  get(id: string) {
    return this.core.call("lists.get", { params: { id } });
  }
  create(body: CreateListBody, options?: RequestOptions) {
    return this.core.call("lists.create", { body, options });
  }
  update(id: string, body: Partial<CreateListBody>, options?: RequestOptions) {
    return this.core.call("lists.update", { params: { id }, body, options });
  }
  delete(id: string, options?: RequestOptions) {
    return this.core.call("lists.delete", { params: { id }, options });
  }
  /** Checks addresses live (DNS, mailbox). Saves each result. Not done in one call for big lists: pass next_offset back. */
  verify(id: string, body: { offset?: number } = {}) {
    return this.core.call("lists.verify", { params: { id }, body });
  }
}

export class SendersResource extends Resource {
  list(params: PageParams = {}) {
    return this.core.call("senders.list", { query: params });
  }
  iterate(params: Omit<PageParams, "cursor"> = {}) {
    return iteratePages((p) => this.list(p), params);
  }
  get(id: string) {
    return this.core.call("senders.get", { params: { id } });
  }
  update(id: string, body: UpdateSenderBody, options?: RequestOptions) {
    return this.core.call("senders.update", { params: { id }, body, options });
  }
  health(id: string) {
    return this.core.call("senders.health", { params: { id } });
  }
  /** Dashboard URL where the user connects a sender themselves. Credentials never go through the API. */
  connectLink(params: { provider?: "aws" | "smtp" | "google_oauth" | "microsoft_oauth" } = {}) {
    return this.core.call("senders.connectLink", { query: params });
  }
}

export class WarmupResource extends Resource {
  get(senderId: string) {
    return this.core.call("warmup.get", { params: { id: senderId } });
  }
  update(senderId: string, body: UpdateWarmupBody, options?: RequestOptions) {
    return this.core.call("warmup.update", { params: { id: senderId }, body, options });
  }
}

export class CampaignsResource extends Resource {
  list(params: PageParams & { status?: CampaignStatus } = {}) {
    return this.core.call("campaigns.list", { query: params });
  }
  iterate(params: { status?: CampaignStatus; limit?: number } = {}) {
    return iteratePages((p) => this.list(p), params);
  }
  get(id: string) {
    return this.core.call("campaigns.get", { params: { id } });
  }
  /** Always created as a draft. Nothing is sent until `launch`. */
  create(body: CampaignInput, options?: RequestOptions) {
    return this.core.call("campaigns.create", { body, options });
  }
  update(id: string, patch: CampaignPatch, options?: RequestOptions) {
    return this.core.call("campaigns.update", { params: { id }, body: patch, options });
  }
  duplicate(id: string, options?: RequestOptions) {
    return this.core.call("campaigns.duplicate", { params: { id }, options });
  }
  archive(id: string, options?: RequestOptions) {
    return this.core.call("campaigns.archive", { params: { id }, options });
  }
  /** Permanently deletes a draft, completed or archived campaign (its leads, sent history and stats). Use dryRun to see what goes. */
  delete(id: string, options?: RequestOptions) {
    return this.core.call("campaigns.delete", { params: { id }, options });
  }
  unarchive(id: string, options?: RequestOptions) {
    return this.core.call("campaigns.unarchive", { params: { id }, options });
  }
  /** Render emails and run launch checks. The returned preview_id is required by `launch` and `schedule`. */
  preview(id: string, body: { contact_id?: string } = {}) {
    return this.core.call("campaigns.preview", { params: { id }, body });
  }
  /** The addresses `testSend` accepts. */
  /** Inbox placement check: risk level, factors with reasons and fixes, measured warm-up counts. Changes nothing. */
  placementCheck(body: import("./schemas/campaigns.js").PlacementCheckBody) {
    return this.core.call("campaigns.placementCheck", { body });
  }
  /** SENDS email 1 to the user's own connected inboxes (seed test). Counts toward the daily test email limit. */
  seedTest(body: import("./schemas/campaigns.js").SeedTestBody) {
    return this.core.call("campaigns.seedTest", { body });
  }
  /** Reads a seed test: where each copy landed so far. */
  getSeedTest(id: string) {
    return this.core.call("campaigns.getSeedTest", { params: { id } });
  }
  /** Renders every step (and B variant) as the inbox shows it. Sends nothing. */
  render(body: { campaign_id?: string; draft?: import("./schemas/campaigns.js").DraftInput; contact_id?: string; sender_id?: string }) {
    return this.core.call("campaigns.render", { body });
  }
  /** SENDS ONE TEST EMAIL. Own and approved addresses only, unless approve_recipient (pass it only after the user approved). */
  testSendAny(body: import("./schemas/campaigns.js").TestSendAnyBody) {
    return this.core.call("campaigns.testSendAny", { body });
  }
  removeTestRecipient(email: string) {
    return this.core.call("campaigns.removeTestRecipient", { params: { email } });
  }
  testRecipients() {
    return this.core.call("campaigns.testRecipients", {});
  }
  /** SENDS ONE EMAIL, only to the account's own addresses (login, team members, sending addresses). Enrolls nobody. */
  testSend(id: string, body: { to: string; step?: number; variant?: "A" | "B"; contact_id?: string; sender_id?: string }) {
    return this.core.call("campaigns.testSend", { params: { id }, body });
  }
  /** SENDS EMAIL. Requires a preview_id from `preview` taken after the last change to the campaign. */
  launch(id: string, previewId: string, opts: { includeInvalid?: boolean; idempotencyKey?: string } = {}) {
    return this.core.call("campaigns.launch", {
      params: { id },
      body: { preview_id: previewId, include_invalid: opts.includeInvalid },
      options: { idempotencyKey: opts.idempotencyKey },
    });
  }
  /** SENDS EMAIL at `scheduledAt`. Requires a fresh preview_id. */
  schedule(id: string, previewId: string, scheduledAt: string, options?: Pick<RequestOptions, "idempotencyKey">) {
    return this.core.call("campaigns.schedule", { params: { id }, body: { preview_id: previewId, scheduled_at: scheduledAt }, options });
  }
  unschedule(id: string, options?: RequestOptions) {
    return this.core.call("campaigns.unschedule", { params: { id }, options });
  }
  /** Enroll contacts added to an active campaign's lists since it launched. */
  enroll(id: string, options?: RequestOptions) {
    return this.core.call("campaigns.enroll", { params: { id }, options });
  }
  pause(id: string, options?: RequestOptions) {
    return this.core.call("campaigns.pause", { params: { id }, options });
  }
  /** SENDS EMAIL (resumes sending). */
  resume(id: string, options?: Pick<RequestOptions, "idempotencyKey">) {
    return this.core.call("campaigns.resume", { params: { id }, options });
  }
  stats(id: string, params: CampaignStatsParams = {}) {
    return this.core.call("campaigns.stats", { params: { id }, query: params });
  }
}

export class AnalyticsResource extends Resource {
  overview(params: AnalyticsParams) {
    return this.core.call("analytics.overview", { query: params });
  }
}

export class RepliesResource extends Resource {
  list(params: ReplyListParams = {}) {
    return this.core.call("replies.list", { query: params });
  }
  iterate(params: Omit<ReplyListParams, "cursor"> = {}) {
    return iteratePages((p) => this.list(p), params);
  }
  /** The reply with its whole thread. */
  get(id: string) {
    return this.core.call("replies.get", { params: { id } });
  }
  /** Re-run EmailQo's AI classification. */
  classify(id: string) {
    return this.core.call("replies.classify", { params: { id } });
  }
  dismiss(id: string, options?: RequestOptions) {
    return this.core.call("replies.dismiss", { params: { id }, options });
  }
  /** SENDS EMAIL. */
  /** SENDS EMAIL (unless dryRun: then it only reports from, to and subject). */
  send(id: string, body: SendReplyBody, options?: Pick<RequestOptions, "idempotencyKey" | "dryRun">) {
    return this.core.call("replies.send", { params: { id }, body, options });
  }
}

export class SuppressionsResource extends Resource {
  list(params: PageParams & { query?: string } = {}) {
    return this.core.call("suppressions.list", { query: params });
  }
  add(emails: string[], options?: RequestOptions) {
    return this.core.call("suppressions.add", { body: { emails }, options });
  }
  remove(emails: string[], options?: RequestOptions) {
    return this.core.call("suppressions.remove", { body: { emails }, options });
  }
  check(emails: string[]) {
    return this.core.call("suppressions.check", { body: { emails } });
  }
}

export class WebhooksResource extends Resource {
  list(params: PageParams = {}) {
    return this.core.call("webhooks.list", { query: params });
  }
  /** The response includes the signing `secret`, shown only once. */
  create(body: CreateWebhookBody, options?: Pick<RequestOptions, "idempotencyKey">) {
    return this.core.call("webhooks.create", { body, options });
  }
  delete(id: string) {
    return this.core.call("webhooks.delete", { params: { id } });
  }
}
