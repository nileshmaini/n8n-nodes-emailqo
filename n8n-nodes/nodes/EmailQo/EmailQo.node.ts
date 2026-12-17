import { EmailQoError, ValidationError, type EmailQo as Client, type schemas } from 'emailqo-sdk';
import {
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
	type INodeExecutionData,
	type INodePropertyOptions,
	type INodeType,
	type INodeTypeDescription,
	type JsonObject,
} from 'n8n-workflow';
import { CREDENTIAL, getClient } from '../shared/client';
import { asData, campaignItem, contactItem, replyItem } from '../shared/items';

const show = (resource: string, operation?: string[]) => ({
	show: { resource: [resource], ...(operation ? { operation } : {}) },
});

const contactFields = (resource: string, operation: string) => [
	{
		displayName: 'Email',
		name: 'email',
		type: 'string' as const,
		placeholder: 'name@email.com',
		required: true,
		default: '',
		displayOptions: show(resource, [operation]),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection' as const,
		placeholder: 'Add Field',
		default: {},
		displayOptions: show(resource, [operation]),
		options: [
			{ displayName: 'Company', name: 'company', type: 'string' as const, default: '' },
			{
				displayName: 'Custom Fields',
				name: 'customFields',
				type: 'fixedCollection' as const,
				typeOptions: { multipleValues: true },
				default: {},
				description: 'Usable in emails as {{field_name}}',
				options: [
					{
						name: 'field',
						displayName: 'Field',
						values: [
							{ displayName: 'Name', name: 'name', type: 'string' as const, default: '' },
							{ displayName: 'Value', name: 'value', type: 'string' as const, default: '' },
						],
					},
				],
			},
			{ displayName: 'First Name', name: 'first_name', type: 'string' as const, default: '' },
			{ displayName: 'Last Name', name: 'last_name', type: 'string' as const, default: '' },
		],
	},
];

const limitFields = (resource: string) => [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean' as const,
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: show(resource, ['getMany']),
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number' as const,
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { resource: [resource], operation: ['getMany'], returnAll: [false] } },
	},
];

function contactInput(email: string, extra: IDataObject): schemas.ContactInput {
	const custom: Record<string, string> = {};
	const rows = ((extra.customFields as IDataObject | undefined)?.field as IDataObject[] | undefined) ?? [];
	for (const row of rows) {
		const key = String(row.name ?? '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
		if (key && row.value !== undefined && row.value !== '') custom[key] = String(row.value);
	}
	const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
	return {
		email: email.trim().toLowerCase(),
		first_name: str(extra.first_name),
		last_name: str(extra.last_name),
		company: str(extra.company),
		custom_fields: Object.keys(custom).length ? custom : undefined,
	};
}

async function collect<T>(iter: AsyncIterable<T>, max: number): Promise<T[]> {
	const out: T[] = [];
	for await (const x of iter) {
		out.push(x);
		if (out.length >= max) break;
	}
	return out;
}

export class EmailQo implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'EmailQo',
		name: 'emailQo',
		icon: { light: 'file:emailqo.svg', dark: 'file:emailqo.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Manage EmailQo contacts, lists, campaigns, replies and suppressions',
		defaults: { name: 'EmailQo' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL, required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Campaign', value: 'campaign' },
					{ name: 'Contact', value: 'contact' },
					{ name: 'List', value: 'list' },
					{ name: 'Reply', value: 'reply' },
					{ name: 'Suppression', value: 'suppression' },
				],
				default: 'contact',
			},

			// ---- operations
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: show('contact'),
				options: [
					{ name: 'Create or Update', value: 'upsert', action: 'Create or update a contact', description: 'Create a new record, or update the current one if it already exists (upsert)' },
					{ name: 'Delete', value: 'delete', action: 'Delete a contact' },
					{ name: 'Get', value: 'get', action: 'Get a contact' },
					{ name: 'Get Many', value: 'getMany', action: 'Get many contacts' },
				],
				default: 'upsert',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: show('list'),
				options: [
					{ name: 'Create', value: 'create', action: 'Create a list' },
					{ name: 'Get Many', value: 'getMany', action: 'Get many lists' },
				],
				default: 'create',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: show('campaign'),
				options: [
					{ name: 'Add Lead', value: 'addLead', action: 'Add a lead to a campaign', description: "Add a contact to the campaign's list; active campaigns start emailing it. Never launches a campaign." },
					{ name: 'Get', value: 'get', action: 'Get a campaign' },
					{ name: 'Get Many', value: 'getMany', action: 'Get many campaigns' },
					{ name: 'Get Stats', value: 'getStats', action: 'Get campaign stats' },
					{ name: 'Pause', value: 'pause', action: 'Pause a campaign' },
				],
				default: 'addLead',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: show('reply'),
				options: [
					{ name: 'Get', value: 'get', action: 'Get a reply', description: 'Get a reply with its email thread' },
					{ name: 'Get Many', value: 'getMany', action: 'Get many replies' },
				],
				default: 'getMany',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: show('suppression'),
				options: [
					{ name: 'Add', value: 'add', action: 'Add an email to the suppression list' },
					{ name: 'Check', value: 'check', action: 'Check whether an email is suppressed' },
				],
				default: 'add',
			},

			// ---- contact
			{
				displayName: 'List Name or ID',
				name: 'listId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getLists' },
				required: true,
				default: '',
				description: 'Every EmailQo contact belongs to one list. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: show('contact', ['upsert']),
			},
			...contactFields('contact', 'upsert'),
			{
				displayName: 'Contact ID',
				name: 'contactId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('contact', ['get', 'delete']),
			},
			...limitFields('contact'),
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: show('contact', ['getMany']),
				options: [
					{ displayName: 'Email', name: 'email', type: 'string', placeholder: 'name@email.com', default: '' },
					{ displayName: 'List ID', name: 'list_id', type: 'string', default: '' },
					{ displayName: 'Search', name: 'query', type: 'string', default: '', description: 'Matches email, name or company' },
					{
						displayName: 'Status',
						name: 'status',
						type: 'options',
						default: 'active',
						options: ['active', 'bounced', 'complained', 'unsubscribed'].map((v) => ({ name: v.charAt(0).toUpperCase() + v.slice(1), value: v })),
					},
				],
			},

			// ---- list
			{ displayName: 'Name', name: 'name', type: 'string', required: true, default: '', displayOptions: show('list', ['create']) },
			{
				displayName: 'Recipients Consented',
				name: 'isConsented',
				type: 'boolean',
				required: true,
				default: false,
				description: 'Whether the people on this list opted in. Gmail-connected senders can only send to consented lists.',
				displayOptions: show('list', ['create']),
			},
			...limitFields('list'),

			// ---- campaign
			{
				displayName: 'Campaign Name or ID',
				name: 'campaignId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getCampaigns' },
				required: true,
				default: '',
				description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
				displayOptions: show('campaign', ['addLead', 'get', 'getStats', 'pause']),
			},
			...contactFields('campaign', 'addLead'),
			{
				displayName: 'Group By',
				name: 'groupBy',
				type: 'options',
				required: true,
				default: 'none',
				description: 'Breakdowns by day or step are not available in the EmailQo API yet',
				options: [
					{ name: 'A/B Variant', value: 'variant' },
					{ name: 'None', value: 'none' },
				],
				displayOptions: show('campaign', ['getStats']),
			},
			...limitFields('campaign'),
			{
				displayName: 'Status',
				name: 'campaignStatus',
				type: 'options',
				required: true,
				default: 'any',
				options: ['any', 'draft', 'scheduled', 'active', 'paused', 'completed', 'archived'].map((v) => ({ name: v.charAt(0).toUpperCase() + v.slice(1), value: v })),
				displayOptions: show('campaign', ['getMany']),
			},

			// ---- reply
			{ displayName: 'Reply ID', name: 'replyId', type: 'string', required: true, default: '', displayOptions: show('reply', ['get']) },
			...limitFields('reply'),
			{
				displayName: 'Filters',
				name: 'replyFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: show('reply', ['getMany']),
				options: [
					{ displayName: 'Campaign ID', name: 'campaign_id', type: 'string', default: '' },
					{
						displayName: 'AI Classification',
						name: 'classification',
						type: 'options',
						default: 'interested',
						options: [
							{ name: 'Interested', value: 'interested' },
							{ name: 'Maybe', value: 'maybe' },
							{ name: 'Needs Info', value: 'needs_info' },
							{ name: 'Not Interested', value: 'not_interested' },
							{ name: 'Out of Office', value: 'out_of_office' },
							{ name: 'Wrong Person', value: 'wrong_person' },
						],
					},
					{ displayName: 'Since', name: 'since', type: 'dateTime', default: '' },
				],
			},

			// ---- suppression
			{
				displayName: 'Email',
				name: 'suppressionEmail',
				type: 'string',
				placeholder: 'name@email.com',
				required: true,
				default: '',
				displayOptions: show('suppression'),
			},
		],
	};

	methods = {
		loadOptions: {
			async getLists(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const eq = await getClient(this);
				const lists = await collect(eq.lists.iterate({ limit: 100 }), 500);
				return lists.map((l) => ({ name: `${l.name} (${l.contact_count})`, value: l.id }));
			},
			async getCampaigns(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const eq = await getClient(this);
				const camps = await collect(eq.campaigns.iterate({ limit: 100 }), 500);
				return camps.map((c) => ({ name: `${c.name} [${c.status}]`, value: c.id }));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		const eq = await getClient(this);

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const results = await run(this, eq, resource, operation, i);
				for (const json of results) out.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				if (error instanceof ValidationError) {
					throw new NodeOperationError(this.getNode(), error.message, { itemIndex: i });
				}
				if (error instanceof EmailQoError) {
					// Pass our message explicitly: otherwise n8n swaps in a generic one per status code.
					throw new NodeApiError(this.getNode(), { message: error.message, code: error.code, httpCode: String(error.status) } as JsonObject, {
						itemIndex: i,
						httpCode: String(error.status),
						message: error.message,
						description: error.requestId ? `EmailQo error code: ${error.code} (request ${error.requestId})` : `EmailQo error code: ${error.code}`,
					});
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [out];
	}
}

async function run(ctx: IExecuteFunctions, eq: Client, resource: string, operation: string, i: number): Promise<IDataObject[]> {
	const p = <T>(name: string, fallback?: T) => ctx.getNodeParameter(name, i, fallback) as T;
	const max = () => (p<boolean>('returnAll', false) ? Number.MAX_SAFE_INTEGER : p<number>('limit', 50));

	if (resource === 'contact') {
		if (operation === 'upsert') {
			const r = await eq.contacts.upsert(p<string>('listId'), contactInput(p<string>('email'), p<IDataObject>('additionalFields', {})));
			return [{ ...contactItem(r.contacts[0]!), created: r.created === 1 }];
		}
		if (operation === 'get') return [contactItem(await eq.contacts.get(p<string>('contactId')))];
		if (operation === 'delete') return [{ deleted: (await eq.contacts.delete([p<string>('contactId')])).deleted }];
		if (operation === 'getMany') {
			const f = p<IDataObject>('filters', {});
			const params = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v !== undefined));
			return (await collect(eq.contacts.iterate({ ...params, limit: 100 } as never), max())).map(contactItem);
		}
	}

	if (resource === 'list') {
		if (operation === 'create') return [asData(await eq.lists.create({ name: p<string>('name'), is_consented: p<boolean>('isConsented', false) }))];
		if (operation === 'getMany') return (await collect(eq.lists.iterate({ limit: 100 }), max())).map(asData);
	}

	if (resource === 'campaign') {
		if (operation === 'get') return [campaignItem(await eq.campaigns.get(p<string>('campaignId')))];
		if (operation === 'getMany') {
			const status = p<string>('campaignStatus', 'any');
			return (await collect(eq.campaigns.iterate({ limit: 100, ...(status !== 'any' ? { status: status as never } : {}) }), max())).map(campaignItem);
		}
		if (operation === 'pause') return [campaignItem(await eq.campaigns.pause(p<string>('campaignId')))];
		if (operation === 'getStats') {
			const groupBy = p<string>('groupBy', 'none');
			return [asData(await eq.campaigns.stats(p<string>('campaignId'), groupBy === 'none' ? {} : { group_by: groupBy as never }))];
		}
		if (operation === 'addLead') {
			const camp = await eq.campaigns.get(p<string>('campaignId'));
			if (!camp.list_id) throw new NodeOperationError(ctx.getNode(), `Campaign "${camp.name}" has no list to add leads to`, { itemIndex: i });
			const contact = (await eq.contacts.upsert(camp.list_id, contactInput(p<string>('email'), p<IDataObject>('additionalFields', {})))).contacts[0]!;
			let outcome: string;
			let willSend = false;
			if (camp.status === 'active') {
				const r = await eq.campaigns.enroll(camp.id);
				if (contact.status !== 'active') outcome = `skipped_${contact.status}`;
				else if (r.enrolled > 0) {
					outcome = 'enrolled';
					willSend = true;
				} else if (r.skipped_active_elsewhere) outcome = 'skipped_active_in_another_campaign';
				else outcome = 'already_enrolled_or_ineligible';
			} else {
				outcome = camp.status === 'draft' || camp.status === 'scheduled' ? 'added_to_list_enrolls_at_launch' : `added_to_list_campaign_${camp.status}`;
			}
			return [{ outcome, will_send: willSend, campaign_id: camp.id, campaign_name: camp.name, campaign_status: camp.status, contact_id: contact.id, list_id: camp.list_id, email: contact.email }];
		}
	}

	if (resource === 'reply') {
		if (operation === 'get') {
			const t = await eq.replies.get(p<string>('replyId'));
			return [{ ...replyItem(t.reply), messages: t.messages as unknown as IDataObject[] }];
		}
		if (operation === 'getMany') {
			const f = p<IDataObject>('replyFilters', {});
			const params = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v !== undefined));
			if (params.since) params.since = new Date(String(params.since)).toISOString();
			return (await collect(eq.replies.iterate({ ...params, limit: 100 } as never), max())).map(replyItem);
		}
	}

	if (resource === 'suppression') {
		const email = p<string>('suppressionEmail').trim().toLowerCase();
		if (operation === 'add') return [{ email, ...(await eq.suppressions.add([email])) }];
		if (operation === 'check') return [asData((await eq.suppressions.check([email])).results[0]!)];
	}

	throw new NodeOperationError(ctx.getNode(), `Unsupported operation "${operation}" for resource "${resource}"`, { itemIndex: i });
}
