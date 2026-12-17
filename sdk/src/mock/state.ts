// In-memory state for the mock API, modelled on the real app's tables
// (see spec/MAIN-APP-FINDINGS.md), with a small realistic seed.
import type { Account } from "../schemas/account.js";
import type { Campaign, CampaignPreview } from "../schemas/campaigns.js";
import type { Metrics } from "../schemas/common.js";
import type { Contact } from "../schemas/contacts.js";
import type { ImportJob } from "../schemas/imports.js";
import type { List } from "../schemas/lists.js";
import type { ReplyClassification, ReplyThread } from "../schemas/replies.js";
import type { Sender, WarmupStatus } from "../schemas/senders.js";
import type { Suppression } from "../schemas/suppressions.js";
import type { Webhook } from "../schemas/webhooks.js";

export interface DailyMetrics {
  date: string;
  metrics: Metrics;
}

/** A contact enrolled in a campaign (the app's sequence_contacts row). Replies live here. */
export interface Lead {
  id: string;
  campaign_id: string;
  contact_id: string;
  status: "active" | "completed" | "replied" | "bounced" | "unsubscribed";
  current_step: number;
  variant: "A" | "B";
  opened: boolean;
  reply: null | {
    subject: string;
    snippet: string;
    replied_at: string;
    dismissed: boolean;
    ai: null | {
      classification: ReplyClassification;
      sentiment: "positive" | "negative" | "neutral";
      summary: string;
      suggested_reply: string;
      urgency: "high" | "medium" | "low";
      classified_at: string;
    };
  };
  messages: ReplyThread["messages"];
}

export interface MockState {
  seq: number;
  /** Agency client workspaces. The mock doesn't partition data by workspace. */
  clients: { id: string; name: string }[];
  workspace: Pick<Account, "id" | "name" | "client_id" | "plan" | "limits" | "created_at">;
  contacts: Map<string, Contact>;
  lists: Map<string, List>;
  senders: Map<string, Sender & { _auth_failures: number }>;
  warmupHistory: Map<string, WarmupStatus["history"]>;
  campaigns: Map<string, Campaign>;
  leads: Map<string, Lead>;
  campaignDaily: Map<string, DailyMetrics[]>;
  suppressions: Map<string, Suppression>;
  webhooks: Map<string, Webhook & { secret: string }>;
  imports: Map<string, ImportJob & { _polls: number }>;
  previews: Map<string, CampaignPreview & { _include_invalid?: boolean }>;
}

export const METRIC_KEYS = ["sent", "delivered", "opened", "clicked", "replied", "interested", "bounced", "unsubscribed", "complained", "failed"] as const;

export function zeroMetrics(): Metrics {
  const m = Object.fromEntries(METRIC_KEYS.map((k) => [k, 0])) as unknown as Metrics;
  return { ...m, open_rate: 0, reply_rate: 0, bounce_rate: 0 };
}

export function withRates(m: Metrics): Metrics {
  const r = (n: number) => (m.sent ? Math.round((n / m.sent) * 10000) / 10000 : 0);
  return { ...m, open_rate: r(m.opened), reply_rate: r(m.replied), bounce_rate: r(m.bounced) };
}

export function addMetrics(a: Metrics, b: Metrics): Metrics {
  const out = { ...a };
  for (const k of METRIC_KEYS) out[k] = (a[k] ?? 0) + (b[k] ?? 0);
  return withRates(out);
}

export function emptyState(now: Date): MockState {
  return {
    seq: 0,
    clients: [{ id: "cli_demo1", name: "Demo client: Northwind Events" }],
    workspace: {
      id: "ws_mock",
      name: "Demo workspace (sample data)",
      client_id: null,
      plan: "growth",
      limits: { contacts_max: 100_000, senders_max: 50, campaigns_max: null },
      created_at: now.toISOString(),
    },
    contacts: new Map(),
    lists: new Map(),
    senders: new Map(),
    warmupHistory: new Map(),
    campaigns: new Map(),
    leads: new Map(),
    campaignDaily: new Map(),
    suppressions: new Map(),
    webhooks: new Map(),
    imports: new Map(),
    previews: new Map(),
  };
}

export function nextId(s: MockState, prefix: string): string {
  s.seq += 1;
  return `${prefix}_${String(s.seq).padStart(4, "0")}`;
}

/** Mock-only heuristic: the real app sets email_status through its verifier. */
export function emailStatusFor(email: string): Contact["email_status"] {
  const domain = email.split("@")[1] ?? "";
  if (domain.includes("invalid")) return "invalid";
  if (domain.includes("catchall") || domain.includes("risky")) return "risky";
  if (domain.includes("unverified")) return "unverified";
  return "valid";
}

const daysAgo = (now: Date, n: number) => new Date(now.getTime() - n * 86_400_000);
const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** The app's sending curve for new senders (lib/sender-limits.ts REAL_SEND_CURVE). */
const RAMP: [number, number][] = [[1, 20], [2, 40], [3, 80], [5, 150], [7, 250], [14, 500]];
/** The app's warm-up curve (lib/sender-limits.ts WARMUP_CURVE). */
const WARMUP: [number, number][] = [[2, 10], [5, 20], [10, 30], [20, 40], [30, 50], [45, 55]];
const PACE = { slower: 2, standard: 1, faster: 0.5 } as const;

function curve(c: [number, number][], day: number, pace: keyof typeof PACE) {
  const d = day / PACE[pace];
  let v = c[0]![1];
  for (const [cd, cv] of c) if (d >= cd) v = cv;
  return v;
}

export function effectiveLimit(s: Sender): number {
  return s.ramp.enabled && s.ramp.day !== null ? Math.min(s.daily_limit, curve(RAMP, s.ramp.day, s.ramp.pace)) : s.daily_limit;
}

export function warmupVolume(day: number, pace: keyof typeof PACE) {
  return curve(WARMUP, day, pace);
}

export function seedState(now: Date): MockState {
  const s = emptyState(now);
  const ts = (n: number) => daysAgo(now, n).toISOString();

  // Senders: two established AWS SES identities, one Gmail account still ramping up.
  const senderSeed: Array<[string, Sender["provider"], number, number]> = [
    ["alex@outreach.acme-mock.com", "aws", 200, 40],
    ["sam@outreach.acme-mock.com", "aws", 200, 35],
    ["jordan@acme-mock.com", "google_oauth", 50, 2],
  ];
  for (const [email, provider, limit, days] of senderSeed) {
    const id = nextId(s, "snd");
    const gmail = provider === "google_oauth";
    const sender: Sender & { _auth_failures: number } = {
      id, from_email: email, provider, from_name: email.split("@")[0]!.replace(/^./, (c) => c.toUpperCase()),
      is_active: true, needs_reconnect: false, daily_limit: limit, effective_daily_limit: limit, sent_today: 0,
      send_pace: "standard",
      ramp: { enabled: gmail, pace: "standard", day: gmail ? days : null },
      warmup: { enabled: !gmail, day: gmail ? 0 : days, pace: "standard", daily_volume: gmail ? 0 : warmupVolume(days, "standard"), available: !gmail },
      last_send_error: null, signature: { title: null, company: null, phone: null, logo_url: null }, created_at: ts(days + 1), _auth_failures: 0,
    };
    sender.effective_daily_limit = effectiveLimit(sender);
    s.senders.set(id, sender);
    if (!gmail) {
      s.warmupHistory.set(id, Array.from({ length: 14 }, (_, i) => {
        const sent = warmupVolume(days - 13 + i, "standard");
        return { date: isoDate(daysAgo(now, 13 - i)), sent, opened: Math.round(sent * 0.7), replied: Math.round(sent * 0.3) };
      }));
    }
  }

  const list: List = { id: nextId(s, "lst"), name: "Trade show exhibitors", contact_count: 0, is_consented: false, created_at: ts(10) };
  s.lists.set(list.id, list);
  const people: Array<[string, string, string, string, Record<string, string>]> = [
    ["dana@northwind-mock.com", "Dana", "Reyes", "Northwind", { title: "Head of Events" }],
    ["lee@contoso-mock.com", "Lee", "Park", "Contoso", { title: "Marketing Director" }],
    ["priya@fabrikam-mock.com", "Priya", "Shah", "Fabrikam", { title: "VP Sales" }],
    ["tom@catchall-mock.com", "Tom", "Berg", "Catchall Co", {}],
    ["mia@globex-mock.com", "Mia", "", "Globex", { title: "Events Manager" }],
  ];
  for (const [email, first, last, company, custom] of people) {
    const id = nextId(s, "ct");
    s.contacts.set(id, {
      id, list_id: list.id, email, first_name: first, last_name: last || null, company, custom_fields: custom,
      status: "active", email_status: emailStatusFor(email), created_at: ts(10), updated_at: ts(10),
    });
  }
  list.contact_count = s.contacts.size;

  const senderIds = [...s.senders.keys()].slice(0, 2);
  const camp: Campaign = {
    id: nextId(s, "cmp"),
    name: "Q4 exhibitor outreach",
    status: "active",
    list_id: list.id,
    extra_list_ids: [],
    sender_ids: senderIds,
    steps: [
      { id: nextId(s, "stp"), step_number: 1, delay_days: 0, subject: "Booth at {{company}}?", body_text: "Hi {{first_name}},\n\nAre you exhibiting this year?", body_html: null, preview_text: "", send_condition: "all", thread_mode: "continue",
        ab_test: { subject: "Quick question, {{first_name}}", body_text: "Hi {{first_name}},\n\nWho handles exhibitor planning at {{company}}?" } },
      { id: nextId(s, "stp"), step_number: 2, delay_days: 3, subject: "", body_text: "Following up on my note.", body_html: null, preview_text: "", send_condition: "all", thread_mode: "continue", ab_test: null },
    ],
    schedule: { timezone: "America/Chicago", days: ["mon", "tue", "wed", "thu", "fri"], window_start_hour: 8, window_end_hour: 17, smart_send_time: false },
    options: { exclude_active_elsewhere: true, send_mode: "paced" },
    scheduled_at: null,
    lead_count: 0,
    auto_pause_reason: null,
    created_at: ts(9), updated_at: ts(8),
  };
  s.campaigns.set(camp.id, camp);
  const contactIds = [...s.contacts.keys()];
  contactIds.slice(0, 4).forEach((cid, i) => {
    const id = nextId(s, "led");
    s.leads.set(id, { id, campaign_id: camp.id, contact_id: cid, status: "active", current_step: 2, variant: i % 2 ? "B" : "A", opened: i < 2, reply: null, messages: [] });
  });
  camp.lead_count = 4;
  s.campaignDaily.set(camp.id, Array.from({ length: 7 }, (_, i) => ({
    date: isoDate(daysAgo(now, 7 - i)),
    metrics: withRates({ ...zeroMetrics(), sent: 120, delivered: 117, opened: 41, clicked: 6, replied: i % 3 === 0 ? 4 : 2, interested: i % 3 === 0 ? 1 : 0, bounced: 3, unsubscribed: i === 2 ? 1 : 0 }),
  })));

  // Two replies already in, both classified by the AI.
  const replies: Array<[number, string, ReplyClassification, "positive" | "neutral", string]> = [
    [0, "Yes, we're exhibiting. Can you send pricing?", "interested", "positive", "Wants pricing for this year's show."],
    [1, "I'm out of office until Monday.", "out_of_office", "neutral", "Auto-reply, back Monday."],
  ];
  const leadsArr = [...s.leads.values()];
  for (const [i, text, label, sentiment, summary] of replies) {
    const lead = leadsArr[i]!;
    const ct = s.contacts.get(lead.contact_id)!;
    const sender = s.senders.get(senderIds[0]!)!;
    lead.status = "replied";
    lead.reply = {
      subject: `Re: Booth at ${ct.company}?`, snippet: text.slice(0, 140), replied_at: ts(2 - i), dismissed: false,
      ai: { classification: label, sentiment, summary, suggested_reply: label === "interested" ? "Happy to. Here's our 2027 pricing..." : "", urgency: label === "interested" ? "high" : "low", classified_at: ts(2 - i) },
    };
    lead.messages = [
      { direction: "outbound", from: sender.from_email, to: ct.email, subject: `Booth at ${ct.company}?`, body_text: `Hi ${ct.first_name},\n\nAre you exhibiting this year?`, sent_at: ts(4) },
      { direction: "inbound", from: ct.email, to: sender.from_email, subject: `Re: Booth at ${ct.company}?`, body_text: text, sent_at: ts(2 - i) },
    ];
  }

  const sup = nextId(s, "sup");
  s.suppressions.set(sup, { id: sup, email: "optout@example-mock.com", reason: "unsubscribed", created_at: ts(20) });
  return s;
}
