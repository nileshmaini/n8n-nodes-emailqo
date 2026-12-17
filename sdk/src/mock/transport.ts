// MockTransport: an in-memory stand-in for the EmailQo API. It is the same
// method + path + JSON contract as the real API (routes.ts), enforces scopes,
// validates request bodies server-side, honours ?dry_run=true, and records the
// webhook deliveries it would make.
import { routes, type RouteKey } from "../routes.js";
import type { Scope } from "../schemas/common.js";
import { Scope as ScopeEnum } from "../schemas/common.js";
import type { Reply } from "../schemas/replies.js";
import type { WebhookEvent, WebhookEventType } from "../schemas/webhooks.js";
import { toApiError, type Transport, type TransportRequest, type TransportResponse } from "../transport.js";
import { signWebhookPayload } from "../webhook-signature.js";
import { MockHttpError, handlers, mockClassify, replyView, type HandlerCtx } from "./handlers.js";
import { addMetrics, effectiveLimit, emptyState, nextId, seedState, withRates, zeroMetrics, type MockState } from "./state.js";

export interface MockOptions {
  /** Scopes granted to the mock API key. Default: all scopes. */
  scopes?: Scope[];
  /** Start with the demo data set. Default true. */
  seed?: boolean;
  /** Clock override for deterministic tests. */
  now?: () => Date;
  /** Called for every webhook delivery the mock would make (e.g. forward to a local URL). */
  onDelivery?: (d: MockDelivery) => void | Promise<void>;
}

export interface MockDelivery {
  webhook_id: string;
  url: string;
  headers: Record<string, string>;
  /** Raw JSON body, exactly as it would be POSTed (use it for signature verification). */
  body: string;
  event: WebhookEvent;
}

interface CompiledRoute {
  key: RouteKey;
  method: string;
  regex: RegExp;
  names: string[];
}

const compiled: CompiledRoute[] = (Object.keys(routes) as RouteKey[])
  .map((key) => {
    const names: string[] = [];
    const pattern = routes[key].path.replace(/:([a-zA-Z_]+)/g, (_, n: string) => {
      names.push(n);
      return "([^/]+)";
    });
    return { key, method: routes[key].method, regex: new RegExp(`^${pattern}$`), names };
  })
  // Static segments win over params: /senders/connect-link before /senders/:id
  .sort((a, b) => a.names.length - b.names.length);

function coerceQuery(q: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(q ?? {})) {
    if (v === undefined || v === null) continue;
    const s = String(v); // round-trip like a real query string
    out[k] = k === "limit" ? Number(s) : s;
  }
  return out;
}

export class MockTransport implements Transport {
  state: MockState;
  readonly scopes: Scope[];
  readonly deliveries: MockDelivery[] = [];
  /** Errors thrown by onDelivery callbacks (they never break the mock). */
  readonly deliveryErrors: unknown[] = [];
  private readonly now: () => Date;
  private readonly onDelivery: MockOptions["onDelivery"];
  /** Deliveries are signed asynchronously but recorded strictly in emit order. */
  private chain: Promise<void> = Promise.resolve();

  constructor(opts: MockOptions = {}) {
    this.now = opts.now ?? (() => new Date());
    this.scopes = opts.scopes ?? [...ScopeEnum.options];
    this.state = opts.seed === false ? emptyState(this.now()) : seedState(this.now());
    this.onDelivery = opts.onDelivery;
  }

  /** Replace all data with a fresh seed (or empty) state. */
  reset(seed = true) {
    this.state = seed ? seedState(this.now()) : emptyState(this.now());
    this.deliveries.length = 0;
  }

  /** Wait for queued webhook deliveries (signing is async). */
  async flush() {
    await this.chain;
  }

  async send(req: TransportRequest): Promise<TransportResponse> {
    const requestId = `req_mock_${Math.random().toString(36).slice(2, 10)}`;
    const headers = { "x-request-id": requestId, "content-type": "application/json" };
    try {
      const body = await this.dispatch(req);
      return { status: 200, headers, body: JSON.parse(JSON.stringify(body ?? null)) };
    } catch (err) {
      if (err instanceof MockHttpError) {
        throw toApiError(
          err.status,
          { error: { code: err.code, message: err.message, request_id: requestId, ...err.extra } },
          headers,
        );
      }
      throw err;
    }
  }

  private async dispatch(req: TransportRequest): Promise<unknown> {
    const path = req.path.split("?")[0]!;
    let match: { route: CompiledRoute; params: Record<string, string> } | undefined;
    for (const route of compiled) {
      if (route.method !== req.method) continue;
      const m = route.regex.exec(path);
      if (m) {
        match = { route, params: Object.fromEntries(route.names.map((n, i) => [n, decodeURIComponent(m[i + 1]!)])) };
        break;
      }
    }
    if (!match) throw new MockHttpError(404, "route_not_found", `No route for ${req.method} ${path}`);

    const def = routes[match.route.key] as (typeof routes)[RouteKey] & { body?: { safeParse(v: unknown): any }; query?: { safeParse(v: unknown): any }; dryRun?: boolean };
    if (!this.scopes.includes(def.scope)) {
      throw new MockHttpError(403, "insufficient_scope", `This API key lacks the "${def.scope}" scope`, { required_scope: def.scope });
    }

    const rawQuery = coerceQuery(req.query);
    const dryRun = rawQuery.dry_run === "true";
    delete rawQuery.dry_run;
    if (dryRun && !def.dryRun) throw new MockHttpError(400, "dry_run_unsupported", `${match.route.key} does not support dry_run`);

    let query: Record<string, unknown> = rawQuery;
    if (def.query) {
      const r = def.query.safeParse(rawQuery);
      if (!r.success) throw validation(r.error.issues);
      query = r.data;
    }
    let body: unknown = req.body === undefined ? undefined : JSON.parse(JSON.stringify(req.body));
    if (def.body) {
      const r = def.body.safeParse(body ?? {});
      if (!r.success) throw validation(r.error.issues);
      body = r.data;
    }

    const ws = req.headers?.["EmailQo-Workspace"];
    const client = ws && ws !== "own" ? this.state.clients.find((c) => c.id === ws) : undefined;
    if (ws && ws !== "own" && !client) throw new MockHttpError(404, "workspace_not_found", `Workspace ${ws} not found for this key`);
    if (match.route.key === "account.get") return { ...this.account(), ...(client ? { name: client.name, client_id: client.id } : {}) };

    // Dry run: execute against a throwaway copy of the state, emit nothing.
    const s = dryRun ? structuredClone(this.state) : this.state;
    const ctx: HandlerCtx = {
      s,
      params: match.params,
      query,
      body,
      now: this.now(),
      dryRun,
      emit: (type, data) => {
        if (!dryRun) this.emit(type, data);
      },
    };
    return handlers[match.route.key](ctx);
  }

  private account() {
    const s = this.state;
    const today = this.now().toISOString().slice(0, 10);
    const sentToday = [...s.campaignDaily.values()].flat().filter((d) => d.date === today).reduce((a, d) => a + d.metrics.sent, 0);
    return {
      ...s.workspace,
      agency_key: true,
      scopes: this.scopes,
      usage: {
        contacts_total: s.contacts.size,
        emails_sent_today: sentToday,
        sender_daily_capacity: [...s.senders.values()].filter((x) => x.is_active && !x.needs_reconnect).reduce((a, x) => a + effectiveLimit(x), 0),
      },
    };
  }

  private emit(type: WebhookEventType, data: Record<string, unknown>) {
    const event = {
      id: nextId(this.state, "evt"),
      type,
      created_at: this.now().toISOString(),
      workspace_id: this.state.workspace.id,
      data,
    } as WebhookEvent;
    for (const hook of this.state.webhooks.values()) {
      if (hook.status !== "active" || !hook.events.includes(type)) continue;
      const body = JSON.stringify(event);
      this.chain = this.chain.then(async () => {
          const sig = await signWebhookPayload(body, hook.secret, Math.floor(this.now().getTime() / 1000));
          const delivery: MockDelivery = {
            webhook_id: hook.id,
            url: hook.url,
            headers: { "content-type": "application/json", "emailqo-signature": sig, "emailqo-event": type },
            body,
            event,
          };
          this.deliveries.push(delivery);
          try {
            await this.onDelivery?.(delivery);
          } catch (err) {
            this.deliveryErrors.push(err);
          }
      });
    }
  }

  // ---- Simulation helpers (mock only): make things happen that only real recipients can cause.

  /**
   * A lead replies (as the app's IMAP/Graph check would detect), then the AI
   * classifies it. Emits reply.received, reply.classified and, when the label
   * is interested, lead.interested. Pass `classification` to skip the
   * keyword-based stand-in classifier.
   */
  simulateReply(opts: { campaignId: string; contactId: string; text: string; classification?: NonNullable<Reply["ai"]>["classification"] }): Reply {
    const s = this.state;
    const lead = [...s.leads.values()].find((l) => l.campaign_id === opts.campaignId && l.contact_id === opts.contactId);
    if (!lead) throw new Error("simulateReply: that contact is not a lead in that campaign");
    const c = s.campaigns.get(opts.campaignId)!;
    const ct = s.contacts.get(opts.contactId)!;
    const now = this.now().toISOString();
    const subject = `Re: ${c.steps[0]?.subject || c.name}`;
    lead.status = "replied";
    lead.reply = { subject, snippet: opts.text.slice(0, 140), replied_at: now, dismissed: false, ai: null };
    lead.messages.push({ direction: "inbound", from: ct.email, to: "", subject, body_text: opts.text, sent_at: now });
    this.bump(c.id, { replied: 1 });
    this.emit("reply.received", { reply: replyView(s, lead) });

    const ai = mockClassify(opts.text);
    lead.reply.ai = { ...ai, classification: opts.classification ?? ai.classification, classified_at: now };
    const reply = replyView(s, lead);
    this.emit("reply.classified", { reply, classification: lead.reply.ai.classification, previous_classification: null });
    if (lead.reply.ai.classification === "interested") {
      this.bump(c.id, { interested: 1 });
      this.emit("lead.interested", { reply, contact: { id: ct.id, email: ct.email }, campaign_id: c.id });
    }
    return reply;
  }

  /** A send to this contact bounces. */
  simulateBounce(opts: { contactId: string; campaignId?: string; bounceType?: "hard" | "soft" }) {
    const ct = this.state.contacts.get(opts.contactId);
    if (!ct) throw new Error("simulateBounce: unknown contact");
    if ((opts.bounceType ?? "hard") === "hard") {
      ct.status = "bounced";
      const id = nextId(this.state, "sup");
      this.state.suppressions.set(id, { id, email: ct.email, reason: "bounced", created_at: this.now().toISOString() });
    }
    if (opts.campaignId) this.bump(opts.campaignId, { bounced: 1 });
    this.emit("contact.bounced", { contact: { id: ct.id, email: ct.email }, campaign_id: opts.campaignId ?? null, bounce_type: opts.bounceType ?? "hard" });
  }

  simulateUnsubscribe(opts: { contactId: string; campaignId?: string }) {
    const ct = this.state.contacts.get(opts.contactId);
    if (!ct) throw new Error("simulateUnsubscribe: unknown contact");
    ct.status = "unsubscribed";
    const id = nextId(this.state, "sup");
    this.state.suppressions.set(id, { id, email: ct.email, reason: "unsubscribed", created_at: this.now().toISOString() });
    if (opts.campaignId) this.bump(opts.campaignId, { unsubscribed: 1 });
    this.emit("contact.unsubscribed", { contact: { id: ct.id, email: ct.email }, campaign_id: opts.campaignId ?? null });
  }

  simulateCampaignCompleted(campaignId: string) {
    const c = this.state.campaigns.get(campaignId);
    if (!c) throw new Error("simulateCampaignCompleted: unknown campaign");
    c.status = "completed";
    const t = this.now().toISOString();
    c.updated_at = t;
    this.emit("campaign.completed", { campaign_id: c.id, name: c.name, completed_at: t });
  }

  simulateSenderDisconnected(senderId: string, reason = "OAuth token revoked") {
    const sd = this.state.senders.get(senderId);
    if (!sd) throw new Error("simulateSenderDisconnected: unknown sender");
    sd.needs_reconnect = true;
    sd.last_send_error = reason;
    sd._auth_failures++;
    this.emit("sender.disconnected", { sender_id: sd.id, email: sd.from_email, reason });
  }

  /** Record sends for today on a campaign (so stats move). */
  simulateSends(campaignId: string, sent: number) {
    this.bump(campaignId, { sent, delivered: sent });
  }

  private bump(campaignId: string, delta: Partial<Record<"sent" | "delivered" | "opened" | "replied" | "interested" | "bounced" | "unsubscribed", number>>) {
    const today = this.now().toISOString().slice(0, 10);
    const days = this.state.campaignDaily.get(campaignId) ?? [];
    let d = days.find((x) => x.date === today);
    if (!d) {
      d = { date: today, metrics: zeroMetrics() };
      days.push(d);
    }
    d.metrics = addMetrics(d.metrics, withRates({ ...zeroMetrics(), ...delta }));
    this.state.campaignDaily.set(campaignId, days);
  }
}

function validation(issues: Array<{ path: PropertyKey[]; message: string }>) {
  const fields: Record<string, string> = {};
  for (const i of issues) fields[i.path.map(String).join(".") || "(root)"] = i.message;
  return new MockHttpError(422, "validation_failed", "Request validation failed", { fields });
}
