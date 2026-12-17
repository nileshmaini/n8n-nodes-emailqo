// Builds an emailqo-sdk client whose HTTP goes through n8n's authenticated
// request helper (so n8n injects the credential and logs the call).
// The SDK is bundled into dist at build time; it is not a runtime dependency.
import { EmailQo } from 'emailqo-sdk';
import { createMock } from 'emailqo-sdk/mock';
import type { IExecuteFunctions, IHookFunctions, ILoadOptionsFunctions, IWebhookFunctions } from 'n8n-workflow';

export type EmailQoContext = IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions | IWebhookFunctions;

export const CREDENTIAL = 'emailQoApi';

function n8nFetch(ctx: EmailQoContext): typeof fetch {
	return (async (input: string | URL | Request, init?: RequestInit) => {
		const headers = { ...((init?.headers ?? {}) as Record<string, string>) };
		delete headers.Authorization; // n8n adds it from the credential
		const res = await ctx.helpers.httpRequestWithAuthentication.call(ctx, CREDENTIAL, {
			url: String(input),
			method: (init?.method ?? 'GET') as 'GET',
			headers,
			body: (init?.body as string | undefined) ?? undefined,
			json: false,
			encoding: 'text',
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		});
		const status = Number(res.statusCode ?? 200);
		const text = typeof res.body === 'string' ? res.body : res.body === undefined ? '' : JSON.stringify(res.body);
		const outHeaders: Record<string, string> = {};
		for (const [k, v] of Object.entries((res.headers ?? {}) as Record<string, unknown>)) {
			if (v !== undefined) outHeaders[k] = Array.isArray(v) ? v.join(', ') : String(v);
		}
		const noBody = [101, 204, 205, 304].includes(status);
		return new Response(noBody ? null : text, { status, headers: outHeaders });
	}) as typeof fetch;
}

type Factory = (ctx: EmailQoContext) => Promise<EmailQo>;

const defaultFactory: Factory = async (ctx) => {
	const creds = await ctx.getCredentials(CREDENTIAL);
	const apiKey = String(creds.apiKey ?? '').trim();
	if (apiKey === 'demo') return createMock({ validateResponses: false }).client;
	return new EmailQo({
		// The real key is injected by n8n; the SDK just needs a placeholder.
		apiKey: 'n8n-managed',
		baseUrl: String(creds.baseUrl || 'https://emailqo.com/api/v1'),
		mock: false,
		fetch: n8nFetch(ctx),
		userAgent: 'n8n-nodes-emailqo/0.1.1',
		maxRetries: 1,
	});
};

let factory: Factory = defaultFactory;

/** Tests swap in a client backed by the in-memory mock. */
export function setClientFactory(f: Factory | null) {
	factory = f ?? defaultFactory;
}

export function getClient(ctx: EmailQoContext): Promise<EmailQo> {
	return factory(ctx);
}
