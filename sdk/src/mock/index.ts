// Mock entry point: `import { createMock } from "emailqo-sdk/mock"`.
import { EmailQo } from "../client.js";
import type { EmailQoOptions } from "../config.js";
import { MockTransport, type MockOptions } from "./transport.js";

export { MockTransport, type MockOptions, type MockDelivery } from "./transport.js";
export { renderTemplate, templateSyntaxProblems, withAutoSignature } from "./handlers.js";
export { parseCsv } from "./csv.js";

/** A client wired to a fresh in-memory mock. Returns both so tests can drive simulations. */
export function createMock(opts: MockOptions & Pick<EmailQoOptions, "validateResponses"> = {}) {
  const { validateResponses = true, ...mockOpts } = opts;
  const mock = new MockTransport(mockOpts);
  const client = new EmailQo({ apiKey: "eqk_mock", mock: true, validateResponses }, mock);
  return { client, mock };
}
