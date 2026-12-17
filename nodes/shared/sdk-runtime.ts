// Replaces emailqo-sdk's runtime module in this package's build (see scripts/build.mjs).
// n8n Cloud forbids globalThis, process and setTimeout in community nodes, so the SDK
// gets its timers from n8n-workflow and its crypto from node:crypto here. The nodes
// always pass fetch and every setting explicitly, so there is no env or default fetch.
import { randomUUID as nodeRandomUUID, webcrypto } from 'node:crypto';
import { sleep as n8nSleep } from 'n8n-workflow';

export function envVar(): string | undefined {
	return undefined;
}

export function defaultFetch(): typeof fetch | undefined {
	return undefined;
}

export function sleep(ms: number): Promise<void> {
	return n8nSleep(ms);
}

export function randomUUID(): string {
	return nodeRandomUUID();
}

export function subtleCrypto(): SubtleCrypto {
	return webcrypto.subtle as unknown as SubtleCrypto;
}
