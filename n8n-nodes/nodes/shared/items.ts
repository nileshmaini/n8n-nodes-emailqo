// Flat output shapes, shared by the action node and the trigger. Same fields
// as the Zapier app so workflows can move between the two.
import type { schemas } from 'emailqo-sdk';
import type { IDataObject } from 'n8n-workflow';

export const replyItem = (r: schemas.Reply): IDataObject => ({
	reply_id: r.id,
	campaign_id: r.campaign_id,
	campaign_name: r.campaign_name,
	contact_id: r.contact_id,
	contact_email: r.contact_email,
	contact_name: r.contact_name,
	subject: r.subject,
	snippet: r.snippet,
	replied_at: r.replied_at,
	classification: r.ai?.classification ?? null,
	sentiment: r.ai?.sentiment ?? null,
	urgency: r.ai?.urgency ?? null,
	ai_summary: r.ai?.summary ?? null,
	suggested_reply: r.ai?.suggested_reply ?? null,
});

/** API objects are plain JSON; n8n's IDataObject just can't see that through zod's loose index signature. */
export const asData = (x: object): IDataObject => x as unknown as IDataObject;

export const contactItem = (c: schemas.Contact): IDataObject => asData(c);
export const campaignItem = (c: schemas.Campaign): IDataObject => asData(c);
