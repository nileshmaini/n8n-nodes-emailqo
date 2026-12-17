export { EmailQo } from "./client.js";
export { DEFAULT_BASE_URL, DEMO_API_KEY, SDK_VERSION, type EmailQoOptions } from "./config.js";
export type { RequestOptions } from "./core.js";
export { iteratePages } from "./core.js";
export * from "./errors.js";
export { routes, buildPath, type RouteDef, type RouteKey, type HttpMethod } from "./routes.js";
export { HttpTransport, type Transport, type TransportRequest, type TransportResponse } from "./transport.js";
export {
  SIGNATURE_HEADER, signWebhookPayload, verifyWebhookSignature, constructWebhookEvent,
} from "./webhook-signature.js";

// Schemas double as runtime validators and as MCP tool input schemas.
export * as schemas from "./schemas/index.js";
export type * from "./schemas/index.js";
