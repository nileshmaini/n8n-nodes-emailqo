import type { IAuthenticateGeneric, Icon, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

export class EmailQoApi implements ICredentialType {
	name = 'emailQoApi';

	displayName = 'EmailQo API';

	icon: Icon = { light: 'file:../nodes/EmailQo/emailqo.svg', dark: 'file:../nodes/EmailQo/emailqo.dark.svg' };

	documentationUrl = 'https://github.com/nileshmaini/n8n-nodes-emailqo#readme';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'In EmailQo, open Integrations, API keys and create a key. The trigger needs the webhooks:manage permission. Use "demo" to try sample data.',
		},
		{
			displayName: 'Workspace',
			name: 'workspace',
			type: 'string',
			default: '',
			description:
				'Only for agency keys that work in all client workspaces: the client workspace ID from EmailQo, or "own". Leave empty for normal keys.',
		},
		{
			displayName: 'API Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://emailqo.com/api/v1',
			description: 'Leave as is unless EmailQo support tells you otherwise',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: { Authorization: '=Bearer {{$credentials.apiKey}}', 'EmailQo-Workspace': '={{$credentials.workspace}}' },
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/me',
		},
	};
}
