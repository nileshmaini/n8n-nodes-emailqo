import { NotFoundError, verifyWebhookSignature, type schemas } from 'emailqo-sdk';
import {
	NodeApiError,
	NodeConnectionTypes,
	type IDataObject,
	type IHookFunctions,
	type INodeType,
	type INodeTypeDescription,
	type IWebhookFunctions,
	type IWebhookResponseData,
	type JsonObject,
} from 'n8n-workflow';
import { CREDENTIAL, getClient } from '../shared/client';
import { replyItem } from '../shared/items';

interface HookState {
	webhookId?: string;
	secret?: string;
}

function flatten(event: schemas.WebhookEvent): IDataObject {
	const base = { event_id: event.id, event: event.type, created_at: event.created_at };
	const d = event.data as IDataObject & { reply?: schemas.Reply; contact?: { id: string; email: string } };
	if (d.reply) return { ...base, ...replyItem(d.reply), ...(event.type === 'reply.classified' ? { previous_classification: d.previous_classification ?? null } : {}) };
	if (d.contact) return { ...base, contact_id: d.contact.id, email: d.contact.email, campaign_id: d.campaign_id ?? null, ...(d.bounce_type ? { bounce_type: d.bounce_type } : {}) };
	return { ...base, ...d };
}

export class EmailQoTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'EmailQo Trigger',
		name: 'emailQoTrigger',
		icon: { light: 'file:emailqo.svg', dark: 'file:emailqo.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when leads reply, are classified interested, bounce or unsubscribe in EmailQo',
		defaults: { name: 'EmailQo Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL, required: true }],
		webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' }],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['lead.interested'],
				options: [
					{ name: 'Campaign Completed', value: 'campaign.completed', description: 'Every lead in a campaign has finished its steps' },
					{ name: 'Contact Bounced', value: 'contact.bounced', description: 'A campaign email bounced (hard or soft)' },
					{ name: 'Contact Unsubscribed', value: 'contact.unsubscribed', description: 'A lead clicked unsubscribe in a campaign email' },
					{ name: 'Lead Marked Interested', value: 'lead.interested', description: "EmailQo's AI classified a reply as interested" },
					{ name: 'New Reply', value: 'reply.received', description: "Any reply, as soon as it's detected" },
					{ name: 'Reply Classified', value: 'reply.classified', description: 'Any reply after the AI labels it' },
					{ name: 'Sender Disconnected', value: 'sender.disconnected', description: 'A sending account was paused and needs reconnecting' },
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const state = this.getWorkflowStaticData('node') as HookState;
				if (!state.webhookId) return false;
				const eq = await getClient(this);
				let cursor: string | undefined;
				do {
					const page = await eq.webhooks.list({ limit: 100, cursor });
					if (page.data.some((hook) => hook.id === state.webhookId)) return true;
					cursor = page.next_cursor ?? undefined;
				} while (cursor);
				delete state.webhookId;
				delete state.secret;
				return false;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				const eq = await getClient(this);
				const events = this.getNodeParameter('events') as schemas.WebhookEventType[];
				try {
					const hook = await eq.webhooks.create({ url: this.getNodeWebhookUrl('default')!, events, description: 'n8n workflow' });
					const state = this.getWorkflowStaticData('node') as HookState;
					state.webhookId = hook.id;
					state.secret = hook.secret;
					return true;
				} catch (error) {
					throw new NodeApiError(this.getNode(), { message: (error as Error).message } as JsonObject);
				}
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				const state = this.getWorkflowStaticData('node') as HookState;
				if (!state.webhookId) return true;
				const eq = await getClient(this);
				try {
					await eq.webhooks.delete(state.webhookId);
				} catch (error) {
					// Already removed in EmailQo is fine; anything else is a real failure.
					if (!(error instanceof NotFoundError)) throw new NodeApiError(this.getNode(), { message: (error as Error).message } as JsonObject);
				}
				delete state.webhookId;
				delete state.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const state = this.getWorkflowStaticData('node') as HookState;
		const raw = (req as unknown as { rawBody?: Buffer }).rawBody?.toString('utf8') ?? JSON.stringify(req.body);
		const signature = this.getHeaderData()['emailqo-signature'] as string | undefined;
		if (state.secret && !(await verifyWebhookSignature(raw, signature, state.secret))) {
			const res = this.getResponseObject();
			res.status(401).json({ error: 'invalid signature' });
			return { noWebhookResponse: true };
		}
		const event = this.getBodyData() as unknown as schemas.WebhookEvent;
		const wanted = this.getNodeParameter('events') as string[];
		if (!event?.type || !wanted.includes(event.type)) return { webhookResponse: 'ignored' };
		return { workflowData: [this.helpers.returnJsonArray([flatten(event)])] };
	}
}
