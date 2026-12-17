// PROVISIONAL. One reply per lead per campaign (stored on sequence_contacts),
// so a reply's id is the campaign-lead id.
import { z } from "zod";
import { Id, PageParams, Timestamp, pageOf } from "./common.js";

export const ReplyClassification = z.enum(["interested", "not_interested", "out_of_office", "wrong_person", "needs_info", "maybe"]);
export type ReplyClassification = z.infer<typeof ReplyClassification>;

export const ReplyAi = z.looseObject({
  classification: ReplyClassification,
  sentiment: z.enum(["positive", "negative", "neutral"]).nullable(),
  summary: z.string(),
  suggested_reply: z.string(),
  urgency: z.enum(["high", "medium", "low"]).nullable().describe("Null if the AI didn't return one"),
  classified_at: Timestamp,
});

export const Reply = z.looseObject({
  id: Id,
  campaign_id: Id,
  campaign_name: z.string(),
  contact_id: Id,
  contact_email: z.string(),
  contact_name: z.string().nullable(),
  subject: z.string(),
  snippet: z.string(),
  replied_at: Timestamp,
  received_in: z.string().nullable().optional().describe("The inbox the reply arrived in: the campaign's Reply-To inbox or the sending address"),
  ai: ReplyAi.nullable().describe("Null until EmailQo's AI has classified the reply"),
});
export type Reply = z.infer<typeof Reply>;
export const ReplyPage = pageOf(Reply);

export const ReplyListParams = PageParams.extend({
  campaign_id: Id.optional(),
  classification: ReplyClassification.optional(),
  query: z.string().optional(),
  since: Timestamp.optional(),
});
export type ReplyListParams = z.infer<typeof ReplyListParams>;

export const ReplyThread = z.looseObject({
  reply: Reply,
  messages: z.array(
    z.looseObject({
      direction: z.enum(["outbound", "inbound"]),
      from: z.string(),
      to: z.string(),
      subject: z.string(),
      body_text: z.string(),
      sent_at: Timestamp,
    }),
  ),
});
export type ReplyThread = z.infer<typeof ReplyThread>;

export const SendReplyBody = z.object({
  body: z.string().min(1).max(20000),
  subject: z.string().max(300).optional().describe("Defaults to Re: <their subject>"),
});
export type SendReplyBody = z.infer<typeof SendReplyBody>;
export const SendReplyResult = z.looseObject({
  sent_to: z.string(),
  from: z.string().describe("The mailbox that emailed this lead; replies continue that thread"),
  subject: z.string().optional(),
  sent_at: Timestamp.nullable().describe("Null for a dry run"),
});
