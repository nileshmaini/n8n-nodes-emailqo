// Mock implementations of every route in routes.ts, following the real app's
// rules (see spec/MAIN-APP-FINDINGS.md). The Record<RouteKey, ...> type forces
// a handler to exist for each route, so the mock can't drift from the table.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { RouteKey } from "../routes.js";
import type { Campaign, CampaignPreview } from "../schemas/campaigns.js";
import type { Metrics } from "../schemas/common.js";
import type { Contact, ContactInput } from "../schemas/contacts.js";
import type { ImportJob } from "../schemas/imports.js";
import type { Reply } from "../schemas/replies.js";
import type { WebhookEventType } from "../schemas/webhooks.js";
import { LIVE_WEBHOOK_EVENTS, isLiveWebhookEvent } from "../schemas/webhooks.js";
import { decodeDataUrl, parseCsv } from "./csv.js";
import {
  addMetrics, effectiveLimit, emailStatusFor, nextId, warmupVolume, withRates, zeroMetrics, type Lead, type MockState,
} from "./state.js";

export class MockHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export interface HandlerCtx {
  s: MockState;
  params: Record<string, string>;
  query: Record<string, any>;
  body: any;
  now: Date;
  dryRun: boolean;
  emit(type: WebhookEventType, data: Record<string, unknown>): void;
}

type Handler = (ctx: HandlerCtx) => unknown;

const PREVIEW_TTL_MS = 15 * 60_000;

// ---- helpers ---------------------------------------------------------------

const notFound = (what: string, id: string) => new MockHttpError(404, "not_found", `${what} ${id} not found`);

function must<T>(map: Map<string, T>, id: string, what: string): T {
  const v = map.get(id);
  if (!v) throw notFound(what, id);
  return v;
}

export function paginate<T>(items: T[], query: { cursor?: string; limit?: number }) {
  const offset = query.cursor ? Number(query.cursor.replace(/^c_/, "")) || 0 : 0;
  const limit = query.limit ?? 25;
  const data = items.slice(offset, offset + limit);
  const next = offset + limit < items.length ? `c_${offset + limit}` : null;
  return { data, next_cursor: next };
}

const isSuppressed = (s: MockState, email: string) => {
  const lower = email.toLowerCase();
  for (const x of s.suppressions.values()) if (x.email === lower) return x;
  return undefined;
};

function recountList(s: MockState, listId: string) {
  const list = s.lists.get(listId);
  if (list) list.contact_count = [...s.contacts.values()].filter((c) => c.list_id === listId).length;
}

function upsertOne(s: MockState, listId: string, input: ContactInput, now: string, dedupe: "update" | "skip" = "update") {
  const email = input.email.toLowerCase();
  const existing = [...s.contacts.values()].find((c) => c.list_id === listId && c.email === email);
  if (existing) {
    if (dedupe === "skip") return { contact: existing, result: "skipped" as const };
    for (const k of ["first_name", "last_name", "company"] as const) if (input[k] !== undefined) existing[k] = input[k]!;
    if (input.custom_fields) existing.custom_fields = { ...existing.custom_fields, ...input.custom_fields };
    existing.updated_at = now;
    return { contact: existing, result: "updated" as const };
  }
  const id = nextId(s, "ct");
  const contact: Contact = {
    id, list_id: listId, email,
    first_name: input.first_name ?? null, last_name: input.last_name ?? null, company: input.company ?? null,
    custom_fields: input.custom_fields ?? {},
    status: isSuppressed(s, email) ? "unsubscribed" : "active",
    email_status: emailStatusFor(email), created_at: now, updated_at: now,
  };
  s.contacts.set(id, contact);
  return { contact, result: "created" as const };
}

const ANY_BRACES = /\{\{([^}]*)\}\}/g;

/**
 * Same rules as the app's personalize() (lib/email-builder.ts):
 *  - {{first_name}} falls back to "there", {{company}} to "your company", {{last_name}}/{{email}}/{{sender_name}} to "".
 *  - spaces inside the braces are allowed ({{ first_name }}), for built-ins and custom fields.
 *  - a custom-field token the contact doesn't have is left in the email as literal text.
 * `unresolved` lists tokens that would be sent literally.
 */
export function renderTemplate(tpl: string, c: Pick<Contact, "first_name" | "last_name" | "company" | "email" | "custom_fields">, senderName = ""): { text: string; unresolved: string[] } {
  let out = tpl
    .replace(/\{\{\s*first_name\s*\}\}/gi, c.first_name?.trim() || "there")
    .replace(/\{\{\s*last_name\s*\}\}/gi, c.last_name?.trim() || "")
    .replace(/\{\{\s*email\s*\}\}/gi, c.email || "")
    .replace(/\{\{\s*company\s*\}\}/gi, c.company?.trim() || "your company")
    .replace(/\{\{\s*sender_name\s*\}\}/gi, senderName.trim());
  for (const [key, value] of Object.entries(c.custom_fields ?? {})) {
    out = out.replace(new RegExp(`\\{\\{\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\}\\}`, "gi"), String(value ?? "").trim());
  }
  const unresolved = [...out.matchAll(ANY_BRACES)].map((m) => `{{${m[1]}}}`);
  return { text: out, unresolved };
}

/** Same rule as the app's withAutoSignature (lib/email-builder.ts): add "Best,\n<name>" unless the body already signs off. */
export function withAutoSignature(body: string, senderName: string): string {
  const signatureRe = /\b(best|thanks|thank you|cheers|regards|sincerely|talk soon|warmly|all the best|kind regards|best regards|yours|ciao|take care)[,.\s\-—]*\s*\n/i;
  const trailing = body.replace(/\s+$/, "").split(/\n/).slice(-4).join("\n");
  const hasSenderVar = /\{\{\s*sender_name\s*\}\}/i.test(body);
  const hasSignOff = signatureRe.test(trailing + "\n") || /\n\s*[—–-]\s*\w+/.test(trailing);
  if (hasSenderVar || hasSignOff || !senderName) return body;
  return body.trimEnd() + "\n\nBest,\n" + senderName;
}

/** Problems visible without any contact: unsupported syntax such as {{first_name|there}}. */
export function templateSyntaxProblems(tpl: string): string[] {
  const problems: string[] = [];
  for (const m of tpl.matchAll(ANY_BRACES)) {
    const inner = m[1]!;
    if (!/^\s*[a-zA-Z0-9_]+\s*$/.test(inner)) problems.push(`{{${inner}}} is not a valid merge field (only {{field_name}}; no fallbacks or filters)`);
  }
  return problems;
}

const DAY_NUM: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** Next sending window: now if inside it (launch sends immediately), else its next opening. Mock approximation: treats the campaign timezone as UTC. */
function nextWindow(c: Campaign, from: Date): string {
  const days = c.schedule.days.map((d) => DAY_NUM[d]);
  const inWindow = (t: Date) => days.includes(t.getUTCDay()) && t.getUTCHours() >= c.schedule.window_start_hour && t.getUTCHours() < c.schedule.window_end_hour;
  if (inWindow(from)) return from.toISOString();
  for (let i = 0; i < 8; i++) {
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + i, c.schedule.window_start_hour));
    if (days.includes(d.getUTCDay()) && d > from) return d.toISOString();
  }
  return from.toISOString();
}

function campaignLists(c: Campaign) {
  return [...new Set([c.list_id, ...c.extra_list_ids].filter((x): x is string => !!x))];
}

function senderPool(s: MockState, c: Campaign) {
  const ids = c.sender_ids.length ? c.sender_ids : [...s.senders.keys()];
  return ids.map((id) => s.senders.get(id)).filter((x) => !!x).filter((x) => c.sender_ids.length || x!.is_active) as Array<NonNullable<ReturnType<MockState["senders"]["get"]>>>;
}

const leadsOf = (s: MockState, campaignId: string) => [...s.leads.values()].filter((l) => l.campaign_id === campaignId);

/** Who would be enrolled right now (mirrors lib/sequences/enroll.ts). */
function eligibility(s: MockState, c: Campaign, includeInvalid: boolean) {
  const lists = campaignLists(c);
  const inLists = [...s.contacts.values()].filter((x) => lists.includes(x.list_id));
  const enrolledContactIds = new Set(leadsOf(s, c.id).map((l) => l.contact_id));
  const enrolledEmails = new Set(leadsOf(s, c.id).map((l) => s.contacts.get(l.contact_id)?.email));
  const activeElsewhere = new Set(
    [...s.leads.values()]
      .filter((l) => l.campaign_id !== c.id && l.status === "active" && ["active", "paused", "scheduled"].includes(s.campaigns.get(l.campaign_id)?.status ?? ""))
      .map((l) => s.contacts.get(l.contact_id)?.email),
  );
  const counts = { in_lists: inLists.length, sendable: 0, invalid: 0, risky: 0, unverified: 0, not_active: 0, suppressed: 0, active_elsewhere: 0, already_enrolled: 0 };
  const seen = new Set<string>();
  const sendable: Contact[] = [];
  for (const ct of inLists) {
    if (enrolledContactIds.has(ct.id) || enrolledEmails.has(ct.email)) { counts.already_enrolled++; continue; }
    if (seen.has(ct.email)) continue; // same person on two of the campaign's lists: enrolled once
    if (ct.status !== "active") { counts.not_active++; continue; }
    if (isSuppressed(s, ct.email)) { counts.suppressed++; continue; }
    if (ct.email_status === "invalid" && !includeInvalid) { counts.invalid++; continue; }
    if (c.options.exclude_active_elsewhere && activeElsewhere.has(ct.email)) { counts.active_elsewhere++; continue; }
    if (ct.email_status === "risky") counts.risky++;
    if (ct.email_status === "unverified") counts.unverified++;
    seen.add(ct.email);
    sendable.push(ct);
  }
  counts.sendable = sendable.length;
  return { counts, sendable };
}

function enroll(s: MockState, c: Campaign, includeInvalid: boolean) {
  const { counts, sendable } = eligibility(s, c, includeInvalid);
  sendable.forEach((ct, i) => {
    const id = nextId(s, "led");
    const hasB = c.steps[0]?.ab_test;
    s.leads.set(id, { id, campaign_id: c.id, contact_id: ct.id, status: "active", current_step: 1, variant: hasB && i % 2 ? "B" : "A", opened: false, reply: null, messages: [] });
  });
  c.lead_count = leadsOf(s, c.id).length;
  return { enrolled: sendable.length, skipped_invalid: counts.invalid, skipped_active_elsewhere: counts.active_elsewhere };
}

function computePreview(s: MockState, c: Campaign, contactId: string | undefined, now: Date): CampaignPreview {
  const lists = campaignLists(c).map((id) => s.lists.get(id)).filter((x) => !!x);
  const { counts, sendable } = eligibility(s, c, false);
  const pool = senderPool(s, c);
  const usable = pool.filter((x) => x.is_active && !x.needs_reconnect);
  const capacity = usable.reduce((a, x) => a + effectiveLimit(x), 0);
  const warnings: CampaignPreview["warnings"] = [];
  const add = (severity: "info" | "warning" | "blocking", code: string, message: string) => warnings.push({ severity, code, message });

  if (!lists.length) add("blocking", "no_list", "Campaign has no list of leads");
  if (counts.sendable === 0) {
    add("blocking", "no_sendable_leads", counts.active_elsewhere
      ? "Every eligible lead is already active in another campaign (turn off exclude_active_elsewhere to send anyway)"
      : "No sendable leads: the lists are empty, or every contact is invalid, unsubscribed, bounced, suppressed or already enrolled");
  }
  if (!usable.length) add("blocking", "no_senders", "No active, connected sender is available to this campaign");
  for (const x of pool) {
    if (x.needs_reconnect) add("warning", "sender_needs_reconnect", `${x.from_email} needs to be reconnected and won't send`);
    else if (!x.is_active) add("warning", "sender_inactive", `${x.from_email} is paused and won't send`);
    else if (x.ramp.enabled && effectiveLimit(x) < x.daily_limit) add("info", "sender_ramping", `${x.from_email} is ramping up: ${effectiveLimit(x)} of ${x.daily_limit} emails/day today`);
  }
  const unconsented = lists.find((l) => !l!.is_consented);
  if (unconsented && usable.some((x) => x.provider === "google_oauth")) {
    add("blocking", "gmail_requires_consented_list", `"${unconsented.name}" isn't marked as consented, and a Gmail-connected sender is in rotation. Gmail senders can only send to consented lists.`);
  }
  for (const st of c.steps) {
    for (const p of [...templateSyntaxProblems(st.subject), ...templateSyntaxProblems(st.body_text), ...(st.ab_test ? [...templateSyntaxProblems(st.ab_test.subject), ...templateSyntaxProblems(st.ab_test.body_text)] : [])]) {
      add("blocking", "invalid_merge_field", `Step ${st.step_number}: ${p}`);
    }
  }
  const unresolvedLeads = sendable.filter((ct) => c.steps.some((st) => [st.subject, st.body_text, st.ab_test?.subject ?? "", st.ab_test?.body_text ?? ""].some((t) => renderTemplate(t, ct).unresolved.length)));
  if (unresolvedLeads.length) add("warning", "missing_custom_fields", `${unresolvedLeads.length} lead(s) lack a custom field used in the emails; it would be sent as literal {{...}} text`);
  if (counts.sendable && counts.risky / counts.sendable > 0.1) add("warning", "risky_emails", `${counts.risky} of ${counts.sendable} leads have risky email addresses`);
  if (counts.sendable && counts.unverified / counts.sendable > 0.3) add("warning", "unverified_emails", `${counts.unverified} of ${counts.sendable} leads aren't verified yet; verifying the list first protects your bounce rate`);
  if (counts.invalid) add("info", "invalid_skipped", `${counts.invalid} invalid address(es) will be skipped`);
  if (counts.active_elsewhere && counts.sendable) add("info", "active_elsewhere_skipped", `${counts.active_elsewhere} lead(s) already active in another campaign will be skipped`);
  if (c.options.send_mode === "bulk") add("info", "bulk_sending", "Bulk mode: emails go out as fast as the AWS SES rate allows");

  const sample = (contactId && s.contacts.get(contactId)) || sendable[0];
  const samples: CampaignPreview["samples"] = [];
  const firstSender = usable[0]?.from_name ?? "";
  if (sample) {
    // As the sender renders them: follow-ups that continue the thread reuse step 1's subject.
    const first = c.steps[0] ? renderTemplate(c.steps[0].subject, sample, firstSender).text : "";
    const subjectFor = (st: Campaign["steps"][number], subject: string, name: string) =>
      st.step_number > 1 && st.thread_mode !== "new" && first ? (first.startsWith("Re: ") ? first : `Re: ${first}`) : renderTemplate(subject, sample, name).text;
    for (const st of c.steps) {
      samples.push({ step: st.step_number, variant: "A", contact_email: sample.email, subject: subjectFor(st, st.subject, firstSender), body: renderTemplate(withAutoSignature(st.body_text, firstSender), sample, firstSender).text });
      if (st.ab_test) {
        const nameB = st.ab_test.from_name || firstSender;
        samples.push({ step: st.step_number, variant: "B", contact_email: sample.email, subject: subjectFor(st, st.ab_test.subject, nameB), body: renderTemplate(withAutoSignature(st.ab_test.body_text, nameB), sample, nameB).text });
      }
    }
  }
  return {
    preview_id: nextId(s, "pvw"),
    campaign_id: c.id,
    expires_at: new Date(now.getTime() + PREVIEW_TTL_MS).toISOString(),
    campaign_updated_at: c.updated_at ?? c.created_at,
    recipients: counts,
    capacity: { senders: usable.length, sender_daily_capacity: capacity, estimated_days_for_first_step: capacity > 0 && counts.sendable ? Math.ceil(counts.sendable / capacity) : null },
    first_send_at: counts.sendable ? nextWindow(c, now) : null,
    samples,
    warnings,
    can_launch: !warnings.some((w) => w.severity === "blocking"),
  };
}

function checkPreview(s: MockState, c: Campaign, previewId: string, now: Date) {
  const p = s.previews.get(previewId);
  if (!p || p.campaign_id !== c.id) throw new MockHttpError(422, "invalid_preview", "Unknown preview_id for this campaign");
  if (Date.parse(p.expires_at) < now.getTime()) throw new MockHttpError(409, "preview_expired", "Preview expired; run preview again");
  if (p.campaign_updated_at !== (c.updated_at ?? c.created_at)) throw new MockHttpError(409, "preview_stale", "Campaign changed after the preview; run preview again");
  if (!p.can_launch) throw new MockHttpError(422, "launch_blocked", p.warnings.filter((w) => w.severity === "blocking").map((w) => w.message).join("; "));
  s.previews.delete(previewId);
}

const STEP_DEFAULTS = { body_html: null, preview_text: "", send_condition: "all" as const, thread_mode: "continue" as const, ab_test: null };

function buildSteps(s: MockState, steps: any[]): Campaign["steps"] {
  return steps.map((st, i) => ({
    ...STEP_DEFAULTS,
    id: nextId(s, "stp"),
    step_number: i + 1,
    delay_days: st.delay_days,
    subject: st.subject ?? "",
    body_text: st.body_text,
    body_html: st.body_html ?? null,
    preview_text: st.preview_text ?? "",
    send_condition: st.send_condition ?? "all",
    thread_mode: st.thread_mode ?? "continue",
    ab_test: st.ab_test ?? null,
  }));
}

function checkRefs(s: MockState, body: any) {
  for (const id of [body.list_id, ...(body.extra_list_ids ?? [])].filter(Boolean)) {
    if (!s.lists.has(id)) throw new MockHttpError(422, "invalid_list", `List ${id} not found`, { fields: { list_id: `unknown list ${id}` } });
  }
  for (const id of body.sender_ids ?? []) {
    if (!s.senders.has(id)) throw new MockHttpError(422, "invalid_sender", `Sender ${id} not found`, { fields: { sender_ids: `unknown sender ${id}` } });
  }
  if (body.schedule && body.schedule.window_end_hour <= body.schedule.window_start_hour) {
    throw new MockHttpError(422, "validation_failed", "window_end_hour must be after window_start_hour", { fields: { "schedule.window_end_hour": "must be after window_start_hour" } });
  }
}

function assertEditable(c: Campaign) {
  if (c.status !== "draft" && c.status !== "paused") {
    throw new MockHttpError(409, "campaign_not_editable", `Campaign is ${c.status}; pause it before editing`);
  }
}

function inRange(date: string, q: { from?: string; to?: string }) {
  return (!q.from || date >= q.from) && (!q.to || date <= q.to);
}

function campaignTotals(s: MockState, id: string, q: { from?: string; to?: string } = {}) {
  return (s.campaignDaily.get(id) ?? []).filter((d) => inRange(d.date, q)).reduce((a, d) => addMetrics(a, d.metrics), zeroMetrics());
}

/** Mock-only: split totals across keys so step/variant breakdowns return something plausible. */
function split(m: Metrics, keys: string[]) {
  return keys.map((key, i) => {
    const part = zeroMetrics();
    for (const k of ["sent", "delivered", "opened", "clicked", "replied", "interested", "bounced", "unsubscribed", "complained", "failed"] as const) {
      const v = m[k] ?? 0;
      part[k] = Math.floor(v / keys.length) + (i < v % keys.length ? 1 : 0);
    }
    return { key, metrics: withRates(part) };
  });
}

export function replyView(s: MockState, l: Lead): Reply {
  const ct = s.contacts.get(l.contact_id);
  const c = s.campaigns.get(l.campaign_id);
  return {
    id: l.id,
    campaign_id: l.campaign_id,
    campaign_name: c?.name ?? "",
    contact_id: l.contact_id,
    contact_email: ct?.email ?? "",
    contact_name: [ct?.first_name, ct?.last_name].filter(Boolean).join(" ") || null,
    subject: l.reply!.subject,
    snippet: l.reply!.snippet,
    replied_at: l.reply!.replied_at,
    ai: l.reply!.ai,
  };
}

function replyLead(s: MockState, id: string): Lead {
  const l = s.leads.get(id);
  if (!l?.reply || l.reply.dismissed) throw notFound("Reply", id);
  return l;
}

/** Mock stand-in for the AI classifier: keyword rules. */
export function mockClassify(text: string): NonNullable<NonNullable<Lead["reply"]>["ai"]> {
  const t = text.toLowerCase();
  const [classification, sentiment, urgency] =
    /out of (the )?office|vacation|back on|away until/.test(t) ? ["out_of_office", "neutral", "low"] as const
    : /not interested|no thanks|remove me|stop/.test(t) ? ["not_interested", "negative", "low"] as const
    : /wrong person|no longer|not the right/.test(t) ? ["wrong_person", "neutral", "low"] as const
    : /pricing|price|call|meeting|demo|interested|let's talk|sounds good/.test(t) ? ["interested", "positive", "high"] as const
    : /\?/.test(t) ? ["needs_info", "neutral", "medium"] as const
    : ["maybe", "neutral", "medium"] as const;
  return { classification, sentiment, urgency, summary: text.slice(0, 80), suggested_reply: "", classified_at: new Date().toISOString() };
}

function processImport(s: MockState, body: any, now: string): ImportJob & { _polls: number } {
  const job: ImportJob & { _polls: number } = {
    id: nextId(s, "imp"), status: "queued", list_id: body.list_id,
    counts: { total: 0, created: 0, updated: 0, skipped: 0, invalid: 0 }, errors: [],
    failure_reason: null, created_at: now, completed_at: null, _polls: 0,
  };
  let rows: any[];
  if (body.source.type === "rows") rows = body.source.rows;
  else {
    const text = decodeDataUrl(body.source.url);
    if (text === null) {
      job.failure_reason = "The mock cannot fetch remote URLs. Use a data:text/csv URL or inline rows.";
      job.status = "failed";
      return job;
    }
    const map: Record<string, string> = body.field_map ?? {};
    rows = parseCsv(text).map((r) => {
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(r)) {
        const norm = k.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
        const target = (map[k] ?? (["email", "first_name", "last_name", "company"].includes(norm) ? norm : `custom.${norm}`)).replace(/^custom\./, "custom.");
        if (target.startsWith("custom.")) { if (v) (out.custom_fields ??= {})[target.slice(7)] = v; }
        else out[target] = v;
      }
      return out;
    });
  }
  rows.forEach((row: any, i: number) => {
    job.counts.total++;
    const email = String(row.email ?? "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      job.counts.invalid++;
      if (job.errors.length < 50) job.errors.push({ row: i + 1, email: email || null, reason: "invalid email" });
      return;
    }
    const { result } = upsertOne(s, body.list_id, { ...row, email }, now, body.dedupe ?? "update");
    job.counts[result]++;
  });
  recountList(s, body.list_id);
  return job;
}

// ---- handlers --------------------------------------------------------------

// ---- mock rendering and test sends (mirror lib/email-render.ts and lib/public-api/test-send.ts) ----
type MockStep = { step_number: number; subject: string; body_text: string; thread_mode?: string | null; preview_text?: string | null; ab_test?: { subject: string; body_text: string; from_name?: string | null } | null };
const SAMPLE = { email: "alex@example.com", first_name: "Alex", last_name: "Rivera", company: "Northwind Agency" };
const approvedTests = new WeakMap<object, Set<string>>();
const testSendsToday = new WeakMap<object, number>();
function mockApproved(s: object): Set<string> {
  let a = approvedTests.get(s);
  if (!a) approvedTests.set(s, (a = new Set()));
  return a;
}
function mockRenderEmail(steps: MockStep[], stepNo: number, variant: "A" | "B", lead: any, sender: { from_name: string | null; from_email: string } | null, testPrefix = false) {
  const st = steps.find((x) => x.step_number === stepNo);
  if (!st) throw new MockHttpError(422, "validation_failed", `There is no step ${stepNo}`, { fields: { step: `must be 1 to ${steps.length}` } });
  if (variant === "B" && !st.ab_test) throw new MockHttpError(422, "validation_failed", `Step ${stepNo} has no variant B`, { fields: { variant: "this step has no B variant" } });
  const l = lead ?? SAMPLE;
  const from = sender ?? { from_name: null, from_email: "no sender connected yet" };
  const name = (variant === "B" && st.ab_test?.from_name) || from.from_name || "";
  const first = steps[0] ? renderTemplate(steps[0].subject, l, from.from_name ?? "").text : "";
  let subject = st.step_number > 1 && st.thread_mode !== "new" && first ? (first.startsWith("Re: ") ? first : `Re: ${first}`) : renderTemplate(variant === "B" ? st.ab_test!.subject : st.subject, l, name).text;
  if (testPrefix) subject = `[Test] ${subject}`;
  const text = renderTemplate(variant === "B" ? st.ab_test!.body_text : st.body_text, l, name).text;
  return { step: st.step_number, variant, from_name: name, from_email: from.from_email, subject, preview_text: st.preview_text ? renderTemplate(st.preview_text, l, name).text : "", text, html: `<p>${text}</p>`, lead_email: l.email, sample_values: !lead };
}
function mockDraftSteps(d: any): MockStep[] {
  return (d.steps as any[]).map((x, i) => ({ step_number: i + 1, subject: x.subject ?? "", body_text: x.body_text, thread_mode: x.thread_mode ?? "continue", preview_text: x.preview_text ?? null, ab_test: x.ab_test ?? null }));
}
function mockSource(s: MockState, body: any) {
  if (!!body.campaign_id === !!body.draft) throw new MockHttpError(422, "validation_failed", "Give either campaign_id or draft", { fields: { campaign_id: "either campaign_id or draft" } });
  if (body.campaign_id) {
    const c = must(s.campaigns, body.campaign_id as string, "Campaign");
    const lists = campaignLists(c);
    const lead = (body.contact_id && s.contacts.get(body.contact_id)) || [...s.contacts.values()].find((x) => lists.includes(x.list_id)) || null;
    const sender = senderPool(s, c).find((x: any) => (body.sender_id ? x.id === body.sender_id : x.is_active && !x.needs_reconnect)) ?? null;
    return { steps: c.steps as MockStep[], lead, sender, title: c.name };
  }
  const d = body.draft;
  const lists = [d.list_id, ...(d.extra_list_ids ?? [])].filter(Boolean);
  const lead = (body.contact_id && s.contacts.get(body.contact_id)) || [...s.contacts.values()].find((x: any) => lists.includes(x.list_id)) || null;
  const sender = [...s.senders.values()].find((x: any) => (body.sender_id ?? d.sender_id ? x.id === (body.sender_id ?? d.sender_id) : x.is_active && !x.needs_reconnect && (!d.sender_ids || d.sender_ids.includes(x.id)))) ?? null;
  return { steps: mockDraftSteps(d), lead, sender, title: d.name ?? "draft campaign" };
}

export const handlers: Record<RouteKey, Handler> = {
  "account.get": () => { throw new Error("handled in transport"); },
  "workspaces.list": ({ s }) => ({
    data: [{ id: "own", client_id: null, name: s.workspace.name }, ...s.clients.map((c) => ({ id: c.id, client_id: c.id, name: c.name }))],
    next_cursor: null,
  }),

  "contacts.list": ({ s, query }) => {
    const q = (query.query ?? "").toLowerCase();
    const items = [...s.contacts.values()].filter((c) =>
      (!q || [c.email, c.first_name, c.last_name, c.company].some((v) => v?.toLowerCase().includes(q))) &&
      (!query.email || c.email === String(query.email).toLowerCase()) &&
      (!query.list_id || c.list_id === query.list_id) &&
      (!query.status || c.status === query.status));
    return paginate(items, query);
  },
  "contacts.get": ({ s, params }) => must(s.contacts, params.id!, "Contact"),
  "contacts.upsert": ({ s, body, now }) => {
    must(s.lists, body.list_id, "List");
    const out = { created: 0, updated: 0, contacts: [] as Contact[], skipped: [] as { email: string; reason: string }[] };
    for (const input of body.contacts) {
      const { contact, result } = upsertOne(s, body.list_id, input, now.toISOString());
      if (result === "created") out.created++;
      else out.updated++;
      out.contacts.push(contact);
    }
    recountList(s, body.list_id);
    return out;
  },
  "contacts.update": ({ s, params, body, now }) => {
    const c = must(s.contacts, params.id!, "Contact");
    upsertOne(s, c.list_id, { ...body, email: c.email }, now.toISOString());
    return c;
  },
  "contacts.delete": ({ s, body }) => {
    let deleted = 0;
    for (const id of body.ids) {
      const c = s.contacts.get(id);
      if (!c) continue;
      s.contacts.delete(id);
      recountList(s, c.list_id);
      for (const [lid, l] of s.leads) if (l.contact_id === id) s.leads.delete(lid);
      deleted++;
    }
    return { deleted };
  },

  "imports.create": ({ s, body, now }) => {
    must(s.lists, body.list_id, "List");
    const job = processImport(s, body, now.toISOString());
    s.imports.set(job.id, job);
    const { _polls, ...pub } = job;
    return pub;
  },
  "imports.get": ({ s, params, now }) => {
    const job = must(s.imports, params.id!, "Import");
    if (job.status === "queued" || job.status === "processing") {
      job._polls++;
      job.status = job._polls >= 2 ? "completed" : "processing";
      if (job.status === "completed") job.completed_at = now.toISOString();
    }
    const { _polls, ...pub } = job;
    return pub;
  },

  "lists.list": ({ s, query }) => paginate([...s.lists.values()], query),
  "lists.get": ({ s, params }) => must(s.lists, params.id!, "List"),
  "lists.create": ({ s, body, now }) => {
    const id = nextId(s, "lst");
    const list = { id, name: body.name, contact_count: 0, is_consented: body.is_consented ?? false, created_at: now.toISOString() };
    s.lists.set(id, list);
    return list;
  },
  "lists.update": ({ s, params, body }) => {
    const l = must(s.lists, params.id!, "List");
    if (body.name !== undefined) l.name = body.name;
    if (body.is_consented !== undefined) l.is_consented = body.is_consented;
    return l;
  },
  "lists.verify": ({ s, params }) => {
    const list = must(s.lists, params.id!, "List");
    const contacts = [...s.contacts.values()].filter((c) => c.list_id === list.id);
    const checked = { valid: 0, risky: 0, invalid: 0, unknown: 0, unverifiable: 0 };
    // Mock verifier: resolves "unverified" with the same domain heuristic the seed uses.
    for (const c of contacts) {
      if (c.email_status === "unverified") {
        const d = c.email.split("@")[1] ?? "";
        c.email_status = d.includes("invalid") ? "invalid" : d.includes("catchall") || d.includes("risky") ? "risky" : "valid";
      }
      if (c.email_status === "valid") checked.valid++;
      else if (c.email_status === "risky") checked.risky++;
      else if (c.email_status === "invalid") checked.invalid++;
      else checked.unknown++;
    }
    const count = (st: string) => contacts.filter((c) => c.email_status === st).length;
    const list_status = { valid: count("valid"), risky: count("risky"), invalid: count("invalid"), unverified: count("unverified"), unknown: 0 };
    list_status.unknown = contacts.length - list_status.valid - list_status.risky - list_status.invalid - list_status.unverified;
    return { list_id: list.id, done: true, next_offset: null, processed: contacts.length, total_contacts: contacts.length, checked_this_call: checked, list_status };
  },
  "lists.delete": ({ s, params, dryRun }) => {
    must(s.lists, params.id!, "List");
    // Like the real API: any campaign using the list (any status) blocks deletion.
    const inUse = [...s.campaigns.values()].find((c) => campaignLists(c).includes(params.id!));
    if (inUse) throw new MockHttpError(409, "list_in_use", `This list is used by campaign "${inUse.name}". Delete that campaign first, or delete the list in the EmailQo dashboard.`);
    if (dryRun) return { deleted: 1 };
    s.lists.delete(params.id!);
    for (const [id, c] of s.contacts) if (c.list_id === params.id) s.contacts.delete(id);
    return { deleted: 1 };
  },

  "senders.list": ({ s, query }) => paginate([...s.senders.values()].map(publicSender), query),
  "senders.get": ({ s, params }) => publicSender(must(s.senders, params.id!, "Sender")),
  "senders.update": ({ s, params, body }) => {
    const sd = must(s.senders, params.id!, "Sender");
    if (body.daily_limit !== undefined) sd.daily_limit = body.daily_limit;
    if (body.is_active !== undefined) sd.is_active = body.is_active;
    if (body.from_name !== undefined) sd.from_name = body.from_name;
    if (body.send_pace !== undefined) sd.send_pace = body.send_pace;
    if (body.ramp_enabled !== undefined) { sd.ramp.enabled = body.ramp_enabled; sd.ramp.day = body.ramp_enabled ? (sd.ramp.day ?? 1) : null; }
    if (body.ramp_pace !== undefined) sd.ramp.pace = body.ramp_pace;
    for (const [k, f] of [["sig_title", "title"], ["sig_company", "company"], ["sig_phone", "phone"], ["sig_logo_url", "logo_url"]] as const) {
      if (body[k] === undefined) continue;
      const v = String(body[k] ?? "").trim() || null;
      if (k === "sig_logo_url" && v && !/^https:\/\/[^\s"'<>`]+$/i.test(v)) throw new MockHttpError(422, "validation_failed", "sig_logo_url must be an https image link", { fields: { sig_logo_url: "https link" } });
      sd.signature = { ...(sd.signature ?? { title: null, company: null, phone: null, logo_url: null }), [f]: v };
    }
    sd.effective_daily_limit = effectiveLimit(sd);
    return publicSender(sd);
  },
  "senders.health": ({ s, params }) => {
    const sd = must(s.senders, params.id!, "Sender");
    const oauth = sd.provider === "google_oauth" || sd.provider === "microsoft_oauth";
    const issues: { code: string; message: string }[] = [];
    if (sd.needs_reconnect) issues.push({ code: "needs_reconnect", message: "Sign-in expired; reconnect this sender in EmailQo" });
    if (!oauth && sd.warmup.day < 14) issues.push({ code: "dmarc_missing", message: "No DMARC record found for the sending domain" });
    return {
      sender_id: sd.id, needs_reconnect: sd.needs_reconnect, consecutive_auth_failures: sd._auth_failures, last_send_error: sd.last_send_error,
      bounce_rate_7d: sd.warmup.day < 14 ? 0.031 : 0.012,
      dns: oauth ? null : { spf: "pass", dkim: "pass", dmarc: sd.warmup.day < 14 ? "missing" : "pass" },
      issues,
    };
  },
  "senders.connectLink": ({ query, now }) => ({
    url: `https://app.emailqo.com/dashboard/senders${query.provider ? `?connect=${query.provider}` : ""}`,
    expires_at: new Date(now.getTime() + 30 * 60_000).toISOString(),
  }),
  "warmup.get": ({ s, params }) => {
    const sd = must(s.senders, params.id!, "Sender");
    return { sender_id: sd.id, ...sd.warmup, history: s.warmupHistory.get(sd.id) ?? [] };
  },
  "warmup.update": ({ s, params, body }) => {
    const sd = must(s.senders, params.id!, "Sender");
    if (!sd.warmup.available) throw new MockHttpError(422, "warmup_unavailable", "Warm-up isn't available for Gmail-connected senders");
    if (body.enabled !== undefined) sd.warmup.enabled = body.enabled;
    if (body.pace !== undefined) sd.warmup.pace = body.pace;
    sd.warmup.daily_volume = sd.warmup.enabled ? warmupVolume(Math.max(sd.warmup.day, 1), sd.warmup.pace) : 0;
    return { sender_id: sd.id, ...sd.warmup, history: s.warmupHistory.get(sd.id) ?? [] };
  },

  "campaigns.list": ({ s, query }) => paginate([...s.campaigns.values()].filter((c) => (query.status ? c.status === query.status : c.status !== "archived")), query),
  "campaigns.get": ({ s, params }) => must(s.campaigns, params.id!, "Campaign"),
  "campaigns.create": ({ s, body, now }) => {
    checkRefs(s, body);
    const t = now.toISOString();
    const c: Campaign = {
      id: nextId(s, "cmp"), name: body.name, status: "draft", list_id: body.list_id, extra_list_ids: body.extra_list_ids ?? [],
      sender_ids: body.sender_ids ?? [], steps: buildSteps(s, body.steps),
      schedule: { smart_send_time: false, ...body.schedule },
      options: { exclude_active_elsewhere: body.options?.exclude_active_elsewhere ?? true, send_mode: body.options?.send_mode ?? "paced", track_opens: body.options?.track_opens ?? true, track_clicks: body.options?.track_clicks ?? true },
      scheduled_at: null, lead_count: 0, auto_pause_reason: null, created_at: t, updated_at: t,
    };
    s.campaigns.set(c.id, c);
    return c;
  },
  "campaigns.update": ({ s, params, body, now }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    assertEditable(c);
    checkRefs(s, { ...body, schedule: body.schedule ? { ...c.schedule, ...body.schedule } : undefined });
    if (body.name !== undefined) c.name = body.name;
    if (body.list_id !== undefined) c.list_id = body.list_id;
    if (body.extra_list_ids !== undefined) c.extra_list_ids = body.extra_list_ids;
    if (body.sender_ids !== undefined) c.sender_ids = body.sender_ids;
    if (body.steps !== undefined) c.steps = buildSteps(s, body.steps);
    if (body.schedule !== undefined) c.schedule = { ...c.schedule, ...body.schedule };
    if (body.options !== undefined) c.options = { ...c.options, ...body.options };
    c.updated_at = now.toISOString();
    return c;
  },
  "campaigns.duplicate": ({ s, params, now }) => {
    const src = must(s.campaigns, params.id!, "Campaign");
    const t = now.toISOString();
    const c: Campaign = { ...structuredClone(src), id: nextId(s, "cmp"), name: `${src.name} (copy)`, status: "draft", steps: buildSteps(s, src.steps), scheduled_at: null, lead_count: 0, auto_pause_reason: null, created_at: t, updated_at: t };
    s.campaigns.set(c.id, c);
    return c;
  },
  "campaigns.delete": ({ s, params, dryRun }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    if (!["draft", "completed", "archived"].includes(c.status)) {
      throw new MockHttpError(409, "campaign_active", `Campaign is ${c.status}; only draft, completed or archived campaigns can be deleted (pause and archive it first)`);
    }
    const leads = [...s.leads.values()].filter((l) => l.campaign_id === c.id);
    const result = {
      id: c.id, name: c.name, status: c.status, deleted: !dryRun, leads: leads.length,
      emails_sent: leads.reduce((n, l) => n + l.messages.filter((m) => m.direction === "outbound").length, 0),
      replies: leads.filter((l) => l.reply).length,
    };
    if (!dryRun) {
      for (const l of leads) s.leads.delete(l.id);
      s.campaigns.delete(c.id);
    }
    return result;
  },
  "campaigns.archive": ({ s, params, now }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    if (c.status === "active" || c.status === "scheduled") throw new MockHttpError(409, "campaign_active", "Pause or unschedule the campaign before archiving it");
    c.status = "archived";
    c.updated_at = now.toISOString();
    return c;
  },
  "campaigns.unarchive": ({ s, params, now }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    if (c.status !== "archived") throw new MockHttpError(409, "invalid_state", `Campaign is ${c.status}`);
    c.status = c.lead_count ? "paused" : "draft";
    c.updated_at = now.toISOString();
    return c;
  },
  "campaigns.preview": ({ s, params, body, now }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    const p = computePreview(s, c, body.contact_id, now);
    s.previews.set(p.preview_id, p);
    return p;
  },
  "campaigns.testRecipients": ({ s }) => {
    const own = [...s.senders.values()].map((x) => x.from_email.toLowerCase()).sort();
    const approved = [...mockApproved(s)].filter((e) => !own.includes(e)).sort();
    return { own, approved, addresses: [...own, ...approved].sort() };
  },
  "campaigns.placementCheck": ({ s, body, now }) => {
    // A small stand-in for lib/placement in the app: tracking and words.
    const src = mockSource(s, body);
    const opts = body.campaign_id ? must(s.campaigns, body.campaign_id as string, "Campaign").options : (body.draft?.options ?? {});
    const factors: any[] = [];
    const tracked = opts.track_opens !== false || opts.track_clicks !== false;
    factors.push(tracked
      ? { key: "tracking", group: "tracking", status: "warn", title: "Tracking", detail: "Open tracking adds a hidden image and click tracking sends every link through emailqo.com", fix: { action: "tracking_off", label: "Turn off tracking for this campaign", params: { track_opens: false, track_clicks: false } } }
      : { key: "tracking", group: "tracking", status: "pass", title: "Tracking", detail: "Open and click tracking are off" });
    const words = ["act now", "risk free", "click here", "buy now"].filter((w) => src.steps.some((st) => `${st.subject} ${st.body_text}`.toLowerCase().includes(w)));
    factors.push(words.length >= 2
      ? { key: "content", group: "content", status: "fail", title: "Words and links", detail: `Spam-trigger words: ${words.map((w) => `"${w}"`).join(", ")}`, fix: { action: "edit_content", label: "Rewrite the flagged parts" } }
      : words.length ? { key: "content", group: "content", status: "warn", title: "Words and links", detail: `Spam-trigger words: "${words[0]}"`, fix: { action: "edit_content", label: "Rewrite the flagged parts" } }
      : { key: "content", group: "content", status: "pass", title: "Words and links", detail: "No spam-trigger words" });
    factors.push({ key: "measured", group: "measured", status: "unknown", title: "Measured by warm-up (last 7 days)", detail: "Not enough warm-up mail yet to measure" });
    const risk = factors.some((f) => f.status === "fail") ? "high" : factors.filter((f) => f.status === "warn").length >= 2 || factors.some((f) => f.status === "warn" && (f.group === "tracking" || f.group === "domain")) ? "medium" : "low";
    const n = factors.filter((f) => f.status === "warn" || f.status === "fail").length;
    const label = risk === "high" ? "High risk" : risk === "medium" ? "Medium risk" : "Low risk";
    return { risk, summary: n ? `${label}: ${n} thing${n === 1 ? "" : "s"} to fix` : `${label}: nothing to fix`, factors, measured: [], checked_at: now.toISOString() };
  },
  "campaigns.seedTest": ({ s, body, now }) => {
    const src = mockSource(s, body);
    if (!src.sender) throw new MockHttpError(409, "no_senders", "No active, connected sender is available");
    const sub = mockRenderEmail(src.steps, 1, "A", src.lead, src.sender).subject;
    const id = nextId(s, "seed");
    const t = { id, campaign_id: body.campaign_id ?? null, subject: sub, from: src.sender.from_email, sent_at: now.toISOString(), done: false, summary: "0 of 2 in the inbox, 2 still arriving",
      results: [{ email: "seed1@inbox-mock.com", provider: "Gmail", status: "pending" }, { email: "seed2@inbox-mock.com", provider: "Outlook", status: "pending" }] };
    ((s as any)._seeds ??= new Map()).set(id, t);
    return t;
  },
  "campaigns.getSeedTest": ({ s, params }) => {
    const t = ((s as any)._seeds as Map<string, any> | undefined)?.get(params.id!);
    if (!t) throw new MockHttpError(404, "not_found", `Seed test ${params.id} not found`);
    // The mock delivers on the second read: one inbox, one Promotions.
    const done = { ...t, done: true, summary: "1 of 2 in the inbox, 1 in Promotions", results: [{ ...t.results[0], status: "inbox" }, { ...t.results[1], status: "promotions" }] };
    (s as any)._seeds.set(t.id, done);
    return done;
  },
  "campaigns.render": ({ s, body, now }) => {
    const src = mockSource(s, body);
    const emails = src.steps.flatMap((st) => (st.ab_test ? ["A", "B"] : ["A"]).map((v) => mockRenderEmail(src.steps, st.step_number, v as "A" | "B", src.lead, src.sender)));
    if (body.all_senders && src.sender) {
      const ids: string[] | undefined = body.campaign_id ? undefined : body.draft?.sender_ids;
      const pool = (body.campaign_id ? senderPool(s, must(s.campaigns, body.campaign_id, "Campaign")) : [...s.senders.values()].filter((x: any) => !ids || ids.includes(x.id)))
        .filter((x: any) => x.is_active && !x.needs_reconnect && x.id !== src.sender!.id);
      for (const other of pool) emails.push(mockRenderEmail(src.steps, 1, "A", src.lead, other));
    }
    const sample = !src.lead;
    return { emails, preview_url: `https://emailqo.com/preview/mock${nextId(s, "pv")}`, preview_expires_at: new Date(now.getTime() + 86400000).toISOString(), sample_values: sample, ...(sample ? { note: "Filled in with sample values; pick a list to see a real lead" } : {}) };
  },
  "campaigns.testSendAny": ({ s, body, now }) => {
    const to = String(body.to ?? "").trim().toLowerCase();
    const own = new Set([...s.senders.values()].map((x) => x.from_email.toLowerCase()));
    const approved = mockApproved(s);
    let recipient: "own" | "approved" | "approved_now" = own.has(to) ? "own" : approved.has(to) ? "approved" : "approved_now";
    if (recipient === "approved_now") {
      if (body.approve_recipient !== true) throw new MockHttpError(403, "test_recipient_needs_approval", `${to} isn't one of your addresses or an approved test recipient. Approve it once to send tests there.`, { to });
      approved.add(to);
    }
    const src = mockSource(s, body);
    if (!src.sender) throw new MockHttpError(409, "no_senders", "No active, connected sender is available");
    const e = mockRenderEmail(src.steps, body.step ?? 1, body.variant ?? "A", src.lead, src.sender, true);
    const used = testSendsToday.get(s) ?? 0;
    if (used >= 30) throw new MockHttpError(402, "test_limit_reached", "You've sent 30 test emails today. The limit resets at midnight UTC.");
    testSendsToday.set(s, used + 1);
    return { sent_to: to, from: src.sender.from_email, subject: e.subject, step: e.step, variant: e.variant, rendered_for: e.lead_email, sample_values: e.sample_values, recipient, message_id: `mock-${nextId(s, "msg")}@emailqo.test`, sent_at: now.toISOString() };
  },
  "campaigns.removeTestRecipient": ({ s, params }) => ({ removed: mockApproved(s).delete(String(params.email).toLowerCase()) }),
  "campaigns.testSend": ({ s, params, body, now }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    const to = String(body.to ?? "").trim().toLowerCase();
    // Mock: the account's own addresses are its sending addresses (no login or team in the mock).
    const allowed = new Set([...s.senders.values()].map((x) => x.from_email.toLowerCase()));
    if (!allowed.has(to) && !mockApproved(s).has(to)) throw new MockHttpError(403, "test_recipient_needs_approval", `${to} isn't one of your addresses or an approved test recipient. Approve it once to send tests there.`, { to });
    const stepNo = body.step ?? 1;
    const st = c.steps.find((x) => x.step_number === stepNo);
    if (!st) throw new MockHttpError(422, "validation_failed", `This campaign has no step ${stepNo}`, { fields: { step: `must be 1 to ${c.steps.length}` } });
    const variant = body.variant ?? "A";
    if (variant === "B" && !st.ab_test) throw new MockHttpError(422, "validation_failed", `Step ${stepNo} has no variant B`, { fields: { variant: "this step has no B variant" } });
    const lead = (body.contact_id && s.contacts.get(body.contact_id)) || [...s.contacts.values()].find((x) => campaignLists(c).includes(x.list_id));
    if (!lead) throw new MockHttpError(422, "validation_failed", "This campaign's lists have no contacts to render the email for");
    const sender = senderPool(s, c).find((x) => (body.sender_id ? x.id === body.sender_id : x.is_active && !x.needs_reconnect));
    if (!sender) throw new MockHttpError(409, "no_senders", "No active, connected sender is available to this campaign");
    const name = (variant === "B" && st.ab_test?.from_name) || sender.from_name || "";
    const first = c.steps[0] ? renderTemplate(c.steps[0].subject, lead, sender.from_name ?? "").text : "";
    const subject = st.step_number > 1 && st.thread_mode !== "new" && first ? (first.startsWith("Re: ") ? first : `Re: ${first}`) : renderTemplate(variant === "B" ? st.ab_test!.subject : st.subject, lead, name).text;
    return { sent_to: to, from: sender.from_email, subject, step: stepNo, variant, rendered_for: lead.email, message_id: `mock-${nextId(s, "msg")}@emailqo.test`, sent_at: now.toISOString() };
  },
  "campaigns.launch": ({ s, params, body, now }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    if (c.status !== "draft") throw new MockHttpError(409, "invalid_state", `Campaign is ${c.status}; only drafts can be launched (use resume for paused campaigns, enroll for active ones)`);
    checkPreview(s, c, body.preview_id, now);
    enroll(s, c, body.include_invalid ?? false);
    c.status = "active";
    c.updated_at = now.toISOString();
    return c;
  },
  "campaigns.schedule": ({ s, params, body, now }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    if (c.status !== "draft") throw new MockHttpError(409, "invalid_state", `Campaign is ${c.status}; only drafts can be scheduled`);
    if (Date.parse(body.scheduled_at) <= now.getTime()) throw new MockHttpError(422, "validation_failed", "scheduled_at must be in the future", { fields: { scheduled_at: "must be in the future" } });
    checkPreview(s, c, body.preview_id, now);
    c.status = "scheduled";
    c.scheduled_at = body.scheduled_at;
    c.updated_at = now.toISOString();
    return c;
  },
  "campaigns.unschedule": ({ s, params, now }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    if (c.status !== "scheduled") throw new MockHttpError(409, "invalid_state", "Only scheduled campaigns can be unscheduled");
    c.status = "draft";
    c.scheduled_at = null;
    c.updated_at = now.toISOString();
    return c;
  },
  "campaigns.enroll": ({ s, params }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    if (c.status !== "active") throw new MockHttpError(409, "invalid_state", `Campaign is ${c.status}; enroll only adds leads to an active campaign (drafts enroll at launch)`);
    return enroll(s, c, false);
  },
  "campaigns.pause": ({ s, params, now }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    if (c.status !== "active") throw new MockHttpError(409, "invalid_state", `Campaign is ${c.status}`);
    c.status = "paused";
    c.updated_at = now.toISOString();
    return c;
  },
  "campaigns.resume": ({ s, params, now }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    if (c.status !== "paused") throw new MockHttpError(409, "invalid_state", `Campaign is ${c.status}`);
    c.status = "active";
    c.auto_pause_reason = null;
    c.updated_at = now.toISOString();
    return c;
  },
  "campaigns.stats": ({ s, params, query }) => {
    const c = must(s.campaigns, params.id!, "Campaign");
    // Mirrors the live API (app/api/v1/campaigns/[id]/stats): all-time only, variant split only.
    if (query.from || query.to) throw new MockHttpError(422, "not_supported_yet", "Date ranges for a single campaign aren't available yet; use GET /v1/analytics with group_by=campaign");
    if (query.group_by && query.group_by !== "variant") throw new MockHttpError(422, "not_supported_yet", `group_by=${query.group_by} isn't available yet; use group_by=variant`);
    const days = s.campaignDaily.get(c.id) ?? [];
    const totals = days.reduce((a, d) => addMetrics(a, d.metrics), zeroMetrics());
    let breakdown: { key: string; metrics: Metrics }[] | null = null;
    if (query.group_by === "variant") breakdown = split(totals, c.steps.some((st) => st.ab_test) ? ["A", "B"] : ["A"]);
    return { campaign_id: c.id, totals, breakdown };
  },

  "analytics.overview": ({ s, query }) => {
    const camps = [...s.campaigns.values()];
    // Mirrors the live API (app/api/v1/analytics): campaign breakdown only.
    if (query.group_by && query.group_by !== "campaign") throw new MockHttpError(422, "not_supported_yet", `group_by=${query.group_by} isn't available yet; use group_by=campaign`);
    const totals = camps.reduce((a, c) => addMetrics(a, campaignTotals(s, c.id, query)), zeroMetrics());
    let breakdown: { key: string; label: string; metrics: Metrics }[] | null = null;
    if (query.group_by === "campaign") breakdown = camps.map((c) => ({ key: c.id, label: c.name, metrics: campaignTotals(s, c.id, query) }));
    return { from: query.from, to: query.to, totals, breakdown };
  },

  "replies.list": ({ s, query }) => {
    const q = (query.query ?? "").toLowerCase();
    const items = [...s.leads.values()]
      .filter((l) => l.reply && !l.reply.dismissed)
      .map((l) => replyView(s, l))
      .filter((r) =>
        (!query.campaign_id || r.campaign_id === query.campaign_id) &&
        (!query.classification || r.ai?.classification === query.classification) &&
        (!query.since || r.replied_at >= query.since) &&
        (!q || r.snippet.toLowerCase().includes(q) || r.contact_email.includes(q) || r.subject.toLowerCase().includes(q)))
      .sort((a, b) => b.replied_at.localeCompare(a.replied_at));
    return paginate(items, query);
  },
  "replies.get": ({ s, params }) => {
    const l = replyLead(s, params.id!);
    return { reply: replyView(s, l), messages: l.messages };
  },
  "replies.classify": ({ s, params, emit }) => {
    const l = replyLead(s, params.id!);
    const previous = l.reply!.ai?.classification ?? null;
    l.reply!.ai = mockClassify(`${l.reply!.subject} ${l.messages.at(-1)?.body_text ?? l.reply!.snippet}`);
    const reply = replyView(s, l);
    emit("reply.classified", { reply, classification: l.reply!.ai.classification, previous_classification: previous });
    if (l.reply!.ai.classification === "interested" && previous !== "interested") {
      emit("lead.interested", { reply, contact: { id: reply.contact_id, email: reply.contact_email }, campaign_id: reply.campaign_id });
    }
    return reply;
  },
  "replies.dismiss": ({ s, params }) => {
    const l = replyLead(s, params.id!);
    const view = replyView(s, l);
    l.reply!.dismissed = true;
    return view;
  },
  "replies.send": ({ s, params, body, now }) => {
    const l = replyLead(s, params.id!);
    const c = s.campaigns.get(l.campaign_id)!;
    const sender = senderPool(s, c)[0];
    if (!sender) throw new MockHttpError(422, "no_sender", "No sender available to reply from");
    const ct = s.contacts.get(l.contact_id)!;
    if (ct.status === "unsubscribed" || ct.status === "complained") throw new MockHttpError(409, "contact_opted_out", `This lead ${ct.status}; EmailQo won't email them again`);
    if (isSuppressed(s, ct.email)) throw new MockHttpError(409, "contact_suppressed", "This lead is on your do-not-contact list");
    const subject = body.subject ?? `Re: ${l.reply!.subject.replace(/^Re:\s*/i, "")}`;
    l.messages.push({ direction: "outbound", from: sender.from_email, to: ct.email, subject, body_text: body.body, sent_at: now.toISOString() });
    return { sent_to: ct.email, from: sender.from_email, subject, sent_at: now.toISOString() };
  },

  "suppressions.list": ({ s, query }) => {
    const q = (query.query ?? "").toLowerCase();
    return paginate([...s.suppressions.values()].filter((x) => !q || x.email.includes(q)), query);
  },
  "suppressions.add": ({ s, body, now }) => {
    let added = 0, already = 0;
    for (const raw of body.emails) {
      const email = raw.toLowerCase();
      if (isSuppressed(s, email)) { already++; continue; }
      const id = nextId(s, "sup");
      s.suppressions.set(id, { id, email, reason: "manual", created_at: now.toISOString() });
      added++;
    }
    return { added, already_present: already };
  },
  "suppressions.remove": ({ s, body }) => {
    const emails = new Set(body.emails.map((v: string) => v.toLowerCase()));
    let removed = 0;
    for (const [id, x] of s.suppressions) if (emails.has(x.email)) { s.suppressions.delete(id); removed++; }
    return { removed };
  },
  "suppressions.check": ({ s, body }) => ({
    results: body.emails.map((e: string) => {
      const hit = isSuppressed(s, e);
      return { email: e, suppressed: !!hit, reason: hit?.reason ?? null };
    }),
  }),

  "webhooks.list": ({ s, query }) => paginate([...s.webhooks.values()].map(({ secret, ...w }) => w), query),
  "webhooks.create": ({ s, body, now }) => {
    const unsupported = (body.events as string[]).filter((e) => !isLiveWebhookEvent(e));
    if (unsupported.length) {
      throw new MockHttpError(422, "unsupported_event", `Not available yet: ${unsupported.join(", ")}. Supported events: ${LIVE_WEBHOOK_EVENTS.join(", ")}`, { fields: { events: `supported: ${LIVE_WEBHOOK_EVENTS.join(", ")}` } });
    }
    const id = nextId(s, "whk");
    const hook = { id, url: body.url, events: body.events, description: body.description ?? null, status: "active" as const, created_at: now.toISOString(), secret: `whsec_mock_${id}` };
    s.webhooks.set(id, hook);
    return hook;
  },
  "webhooks.delete": ({ s, params }) => {
    must(s.webhooks, params.id!, "Webhook");
    s.webhooks.delete(params.id!);
    return { deleted: 1 };
  },
};

function publicSender(sd: MockState["senders"] extends Map<string, infer V> ? V : never) {
  const { _auth_failures, ...pub } = sd;
  return { ...pub, effective_daily_limit: effectiveLimit(sd) };
}
