import type { EmailQo as Client } from 'emailqo-sdk';
import { createMock, type MockTransport } from 'emailqo-sdk/mock';
import { NodeApiError, type IDataObject, type IExecuteFunctions, type IHookFunctions, type ILoadOptionsFunctions, type IWebhookFunctions } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EmailQo } from '../nodes/EmailQo/EmailQo.node';
import { EmailQoTrigger } from '../nodes/EmailQoTrigger/EmailQoTrigger.node';
import { setClientFactory } from '../nodes/shared/client';

let eq: Client;
let mock: MockTransport;
beforeEach(() => {
	({ client: eq, mock } = createMock());
	setClientFactory(async () => eq);
});
afterEach(() => setClientFactory(null));

type HttpOptions = { url: string; method: string; headers: Record<string, string>; [k: string]: unknown };

const node = { id: '1', name: 'EmailQo', type: 'n8n-nodes-emailqo.emailQo', typeVersion: 1, position: [0, 0], parameters: {} };

function execCtx(items: Record<string, unknown>[], { continueOnFail = false, creds = { apiKey: 'eqk_x', baseUrl: 'https://api.test/v1' }, http }: { continueOnFail?: boolean; creds?: Record<string, string>; http?: (o: HttpOptions) => unknown } = {}) {
	return {
		getInputData: () => items.map(() => ({ json: {} })),
		getNodeParameter: (name: string, i: number, fallback?: unknown) => (name in items[i]! ? items[i]![name] : fallback),
		getNode: () => node,
		continueOnFail: () => continueOnFail,
		getCredentials: async () => creds,
		helpers: {
			httpRequestWithAuthentication: async (_cred: string, o: HttpOptions) => http!(o),
			returnJsonArray: (x: IDataObject[]) => x.map((json) => ({ json })),
		},
	} as unknown as IExecuteFunctions;
}

const run = async (items: Record<string, unknown>[], opts?: Parameters<typeof execCtx>[1]) => (await new EmailQo().execute.call(execCtx(items, opts)))[0]!;

describe('EmailQo node', () => {
	it('contact: create or update into a list, then find by email', async () => {
		const list = (await eq.lists.list()).data[0]!;
		const [r] = await run([
			{ resource: 'contact', operation: 'upsert', listId: list.id, email: ' New@Acme.io ', additionalFields: { first_name: 'Nia', customFields: { field: [{ name: 'Job Title', value: 'CMO' }] } } },
		]);
		expect(r!.json).toMatchObject({ email: 'new@acme.io', list_id: list.id, created: true, custom_fields: { job_title: 'CMO' } });
		expect(r!.pairedItem).toEqual({ item: 0 });
		const found = await run([{ resource: 'contact', operation: 'getMany', returnAll: true, filters: { email: 'new@acme.io' } }]);
		expect(found).toHaveLength(1);
	});

	it('campaign: add lead waits for launch on drafts, enrolls on active campaigns, never launches', async () => {
		const sender = (await eq.senders.list()).data.find((s) => s.provider === 'aws')!;
		const list = await eq.lists.create({ name: 'n8n' });
		const draft = await eq.campaigns.create({ name: 'Draft', list_id: list.id, sender_ids: [sender.id], steps: [{ delay_days: 0, subject: 's', body_text: 'b' }], schedule: { timezone: 'UTC', days: ['mon'], window_start_hour: 9, window_end_hour: 17 } });
		const active = (await eq.campaigns.list({ status: 'active' })).data[0]!;
		const out = await run([
			{ resource: 'campaign', operation: 'addLead', campaignId: draft.id, email: 'a@lead.io', additionalFields: {} },
			{ resource: 'campaign', operation: 'addLead', campaignId: active.id, email: 'b@lead.io', additionalFields: {} },
		]);
		expect(out.map((o) => o.json.outcome)).toEqual(['added_to_list_enrolls_at_launch', 'enrolled']);
		expect(out.map((o) => o.pairedItem)).toEqual([{ item: 0 }, { item: 1 }]);
		expect((await eq.campaigns.get(draft.id)).status).toBe('draft');
	});

	it('replies: get many interested, with AI fields; get one with thread', async () => {
		const [r] = await run([{ resource: 'reply', operation: 'getMany', returnAll: false, limit: 10, replyFilters: { classification: 'interested' } }]);
		expect(r!.json).toMatchObject({ classification: 'interested', sentiment: 'positive', urgency: 'high' });
		const [t] = await run([{ resource: 'reply', operation: 'get', replyId: r!.json.reply_id }]);
		expect((t!.json.messages as unknown[]).length).toBeGreaterThan(0);
	});

	it('stats, lists, suppression', async () => {
		const camp = (await eq.campaigns.list({ status: 'active' })).data[0]!;
		const out = await run([
			{ resource: 'campaign', operation: 'getStats', campaignId: camp.id, groupBy: 'variant' },
			{ resource: 'list', operation: 'create', name: 'From n8n', isConsented: true },
			{ resource: 'suppression', operation: 'add', suppressionEmail: 'No@Thanks.io' },
			{ resource: 'suppression', operation: 'check', suppressionEmail: 'no@thanks.io' },
		]);
		expect((out[0]!.json.breakdown as unknown[]).length).toBe(2);
		expect(out[1]!.json).toMatchObject({ name: 'From n8n', is_consented: true });
		expect(out[3]!.json).toMatchObject({ suppressed: true, reason: 'manual' });
	});

	it('API errors become NodeApiError; continueOnFail returns an error item instead', async () => {
		await expect(run([{ resource: 'campaign', operation: 'get', campaignId: 'cmp_missing' }])).rejects.toBeInstanceOf(NodeApiError);
		const [r] = await run([{ resource: 'campaign', operation: 'get', campaignId: 'cmp_missing' }], { continueOnFail: true });
		expect(r!.json.error).toMatch(/not found/);
	});

	it('dropdowns load lists and campaigns', async () => {
		const n = new EmailQo();
		const lists = await n.methods.loadOptions.getLists.call(execCtx([]) as unknown as ILoadOptionsFunctions);
		expect(lists[0]!.name).toMatch(/\(\d+\)$/);
		const camps = await n.methods.loadOptions.getCampaigns.call(execCtx([]) as unknown as ILoadOptionsFunctions);
		expect(camps[0]!.name).toMatch(/\[(active|draft|paused|completed|scheduled|archived)\]$/);
	});
});

describe('n8n HTTP adapter (default client)', () => {
	it('routes SDK calls through httpRequestWithAuthentication without its own Authorization header', async () => {
		setClientFactory(null);
		const calls: HttpOptions[] = [];
		const http = (o: HttpOptions) => {
			calls.push(o);
			return { statusCode: 404, headers: { 'content-type': 'application/json', 'x-request-id': 'r1' }, body: JSON.stringify({ error: { code: 'not_found', message: 'Campaign x not found' } }) };
		};
		await expect(run([{ resource: 'campaign', operation: 'get', campaignId: 'x' }], { http })).rejects.toThrow(/not found/);
		expect(calls[0]).toMatchObject({ url: 'https://api.test/v1/campaigns/x', method: 'GET', returnFullResponse: true, ignoreHttpStatusErrors: true, json: false });
		expect(calls[0]!.headers.Authorization).toBeUndefined();
	});

	it('API key "demo" runs on sample data with no HTTP at all', async () => {
		setClientFactory(null);
		const out = await run([{ resource: 'campaign', operation: 'getMany', returnAll: true, campaignStatus: 'any' }], { creds: { apiKey: 'demo', baseUrl: '' }, http: () => { throw new Error('no HTTP expected'); } });
		expect(out[0]!.json.name).toBe('Q4 exhibitor outreach');
	});
});

describe('EmailQo Trigger', () => {
	function hookCtx(events: string[], staticData: Record<string, unknown>) {
		return {
			getWorkflowStaticData: () => staticData,
			getNodeParameter: () => events,
			getNodeWebhookUrl: () => 'https://n8n.example.com/webhook/abc/webhook',
			getNode: () => node,
			getCredentials: async () => ({ apiKey: 'x', baseUrl: '' }),
			helpers: {},
		} as unknown as IHookFunctions;
	}

	it('creates, finds and deletes its EmailQo webhook', async () => {
		const t = new EmailQoTrigger();
		const sd: Record<string, unknown> = {};
		const ctx = hookCtx(['lead.interested', 'reply.received'], sd);
		expect(await t.webhookMethods.default.checkExists.call(ctx)).toBe(false);
		expect(await t.webhookMethods.default.create.call(ctx)).toBe(true);
		expect(sd.webhookId).toMatch(/^whk_/);
		expect(mock.state.webhooks.get(sd.webhookId as string)!.events).toEqual(['lead.interested', 'reply.received']);
		expect(await t.webhookMethods.default.checkExists.call(ctx)).toBe(true);
		const id = sd.webhookId as string;
		expect(await t.webhookMethods.default.delete.call(ctx)).toBe(true);
		expect(mock.state.webhooks.has(id)).toBe(false);
		expect(sd.webhookId).toBeUndefined();
	});

	it('accepts signed deliveries, rejects forged ones, ignores unsubscribed events', async () => {
		const t = new EmailQoTrigger();
		const sd: Record<string, unknown> = {};
		await t.webhookMethods.default.create.call(hookCtx(['lead.interested'], sd));
		const camp = (await eq.campaigns.list({ status: 'active' })).data[0]!;
		const lead = [...mock.state.leads.values()].find((l) => l.campaign_id === camp.id && !l.reply)!;
		mock.simulateReply({ campaignId: camp.id, contactId: lead.contact_id, text: 'Yes please, send pricing', classification: 'interested' });
		await mock.flush();
		const d = mock.deliveries.find((x) => x.event.type === 'lead.interested')!;

		let status = 0;
		const webhookCtx = (body: string, signature: string, events = ['lead.interested']) => ({
			getRequestObject: () => ({ rawBody: Buffer.from(body), body: JSON.parse(body) }),
			getHeaderData: () => ({ 'emailqo-signature': signature }),
			getBodyData: () => JSON.parse(body),
			getWorkflowStaticData: () => sd,
			getNodeParameter: () => events,
			getResponseObject: () => ({ status: (s: number) => { status = s; return { json: () => undefined }; } }),
			helpers: { returnJsonArray: (x: IDataObject[]) => x.map((json) => ({ json })) },
		}) as unknown as IWebhookFunctions;

		const ok = await t.webhook.call(webhookCtx(d.body, d.headers['emailqo-signature']!));
		expect(ok.workflowData![0]![0]!.json).toMatchObject({ event: 'lead.interested', classification: 'interested', campaign_id: camp.id, event_id: d.event.id });

		const forged = await t.webhook.call(webhookCtx(d.body.replace('pricing', 'PRICING'), d.headers['emailqo-signature']!));
		expect(forged).toEqual({ noWebhookResponse: true });
		expect(status).toBe(401);

		const ignored = await t.webhook.call(webhookCtx(d.body, d.headers['emailqo-signature']!, ['reply.received']));
		expect(ignored).toEqual({ webhookResponse: 'ignored' });
	});
});
