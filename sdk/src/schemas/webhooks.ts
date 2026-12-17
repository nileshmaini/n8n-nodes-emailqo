// PROVISIONAL: proposed event names and payloads. See spec/webhooks.md.
import { z } from "zod";
import { Id, PageParams, Timestamp, pageOf } from "./common.js";
import { Reply, ReplyClassification } from "./replies.js";

export const WebhookEventType = z.enum([
  "reply.received",
  "reply.classified",
  "lead.interested",
  "campaign.completed",
  "contact.bounced",
  "contact.unsubscribed",
  "sender.disconnected",
]);
export type WebhookEventType = z.infer<typeof WebhookEventType>;

/**
 * Events the EmailQo API emits. Kept as its own list so integrations only
 * offer events that actually fire (the API rejects others with 422
 * unsupported_event). All of them are live since emailqo#286.
 */
export const LIVE_WEBHOOK_EVENTS = WebhookEventType.options;
export type LiveWebhookEventType = (typeof LIVE_WEBHOOK_EVENTS)[number];
export const isLiveWebhookEvent = (e: string): e is LiveWebhookEventType => (LIVE_WEBHOOK_EVENTS as readonly string[]).includes(e);

export const Webhook = z.looseObject({
  id: Id,
  url: z.url(),
  events: z.array(WebhookEventType),
  description: z.string().nullable(),
  status: z.enum(["active", "disabled"]),
  created_at: Timestamp,
});
export type Webhook = z.infer<typeof Webhook>;
export const WebhookPage = pageOf(Webhook);
export const WebhookListParams = PageParams;

export const CreateWebhookBody = z.object({
  url: z.url().refine((u) => u.startsWith("https://"), "webhook URL must be https"),
  events: z.array(WebhookEventType).min(1),
  description: z.string().max(200).optional(),
});
export type CreateWebhookBody = z.infer<typeof CreateWebhookBody>;
export const CreatedWebhook = Webhook.extend({
  secret: z.string().describe("Signing secret. Returned once, at creation."),
});
export type CreatedWebhook = z.infer<typeof CreatedWebhook>;

// ---- Event payloads -------------------------------------------------------

const ContactRef = z.looseObject({ id: Id, email: z.string() });

const envelope = <T extends WebhookEventType, D extends z.ZodType>(type: T, data: D) =>
  z.looseObject({
    id: Id.describe("Event id; use it to de-duplicate retried deliveries"),
    type: z.literal(type),
    created_at: Timestamp,
    workspace_id: Id,
    data,
  });

export const WebhookEvent = z.discriminatedUnion("type", [
  envelope("reply.received", z.looseObject({ reply: Reply })),
  envelope(
    "reply.classified",
    z.looseObject({ reply: Reply, classification: ReplyClassification, previous_classification: ReplyClassification.nullable() }),
  ),
  envelope("lead.interested", z.looseObject({ reply: Reply, contact: ContactRef, campaign_id: Id })),
  envelope("campaign.completed", z.looseObject({ campaign_id: Id, name: z.string(), completed_at: Timestamp })),
  envelope(
    "contact.bounced",
    z.looseObject({ contact: ContactRef, campaign_id: Id.nullable(), bounce_type: z.enum(["hard", "soft"]) }),
  ),
  envelope("contact.unsubscribed", z.looseObject({ contact: ContactRef, campaign_id: Id.nullable() })),
  envelope("sender.disconnected", z.looseObject({ sender_id: Id, email: z.string(), reason: z.string() })),
]);
export type WebhookEvent = z.infer<typeof WebhookEvent>;
