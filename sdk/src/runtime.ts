// The SDK's only contact with the host environment: env vars, the default fetch,
// timers and Web Crypto. Kept in one module so a stricter host can swap it at build
// time. n8n Cloud forbids globalThis, process and setTimeout in community nodes, so
// the n8n package bundles packages/n8n-nodes/nodes/shared/sdk-runtime.ts instead.

/** An environment variable, or undefined where `process` doesn't exist. */
export function envVar(name: string): string | undefined {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.[name];
}

/** The platform fetch, if there is one. */
export function defaultFetch(): typeof fetch | undefined {
  return typeof globalThis.fetch === "function" ? globalThis.fetch : undefined;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function randomUUID(): string {
  return globalThis.crypto.randomUUID();
}

/** Web Crypto's SubtleCrypto (Node >= 20, browsers, edge runtimes). */
export function subtleCrypto(): SubtleCrypto {
  return globalThis.crypto.subtle;
}
