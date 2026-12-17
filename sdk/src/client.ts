import { resolveConfig, type EmailQoOptions } from "./config.js";
import { Core } from "./core.js";
import { MockTransport } from "./mock/transport.js";
import {
  AccountResource, AnalyticsResource, WorkspacesResource, CampaignsResource, ContactsResource, ImportsResource, ListsResource,
  RepliesResource, SendersResource, SuppressionsResource, WarmupResource, WebhooksResource,
} from "./resources.js";
import { HttpTransport, type Transport } from "./transport.js";

export class EmailQo {
  readonly account: AccountResource;
  readonly workspaces: WorkspacesResource;
  readonly contacts: ContactsResource;
  readonly imports: ImportsResource;
  readonly lists: ListsResource;
  readonly senders: SendersResource;
  readonly warmup: WarmupResource;
  readonly campaigns: CampaignsResource;
  readonly analytics: AnalyticsResource;
  readonly replies: RepliesResource;
  readonly suppressions: SuppressionsResource;
  readonly webhooks: WebhooksResource;
  /** True when talking to the in-memory mock rather than the real API. */
  readonly isMock: boolean;
  private readonly options: EmailQoOptions;
  private readonly transport: Transport;

  /**
   * Same key, another workspace (agency keys). The mock shares its state across
   * workspaces; the real API scopes every request to the chosen workspace.
   */
  withWorkspace(workspace: string): EmailQo {
    return new EmailQo({ ...this.options, workspace }, this.isMock ? this.transport : undefined);
  }

  /**
   * @param options  see EmailQoOptions. Everything falls back to env vars
   *                 (EMAILQO_API_KEY, EMAILQO_BASE_URL, EMAILQO_MOCK).
   * @param transport  advanced: supply your own transport (e.g. a shared MockTransport in tests).
   */
  constructor(options: EmailQoOptions = {}, transport?: Transport) {
    this.options = options;
    const config = resolveConfig(options);
    this.isMock = config.mock || transport instanceof MockTransport;
    const t = transport ?? (config.mock ? new MockTransport() : new HttpTransport(config));
    const core = new Core(config, t);
    this.account = new AccountResource(core);
    this.workspaces = new WorkspacesResource(core);
    this.transport = t;
    this.contacts = new ContactsResource(core);
    this.imports = new ImportsResource(core);
    this.lists = new ListsResource(core);
    this.senders = new SendersResource(core);
    this.warmup = new WarmupResource(core);
    this.campaigns = new CampaignsResource(core);
    this.analytics = new AnalyticsResource(core);
    this.replies = new RepliesResource(core);
    this.suppressions = new SuppressionsResource(core);
    this.webhooks = new WebhooksResource(core);
  }
}
