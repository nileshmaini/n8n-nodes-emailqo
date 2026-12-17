# n8n-nodes-emailqo

n8n community nodes for [EmailQo](https://emailqo.com), the cold email platform with warmup, inbox health checks and AI reply classification.

## Installation

In n8n: **Settings, Community Nodes, Install**, then enter `n8n-nodes-emailqo`.

See n8n's [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) for self-hosted setups.

## Credentials

1. In EmailQo, open **Integrations, API keys** and create a key. The trigger needs the `webhooks:manage` permission. No node can send email, so the key doesn't need the send permission.
2. In n8n, create an **EmailQo API** credential and paste the key. Leave the API base URL as it is.

Agencies: use one credential per client, with the client's workspace ID in **Workspace**.

## Operations

**EmailQo** (also usable as a tool by n8n's AI Agent)

| Resource | Operations |
|---|---|
| Contact | Create or update (in a list), get, get many, delete |
| List | Create, get many |
| Campaign | Add lead, get, get many, get stats, pause |
| Reply | Get (with thread), get many (filter by AI classification, campaign, date) |
| Suppression | Add, check |

**Add lead** puts the contact into the campaign's list. If the campaign is active, the lead is enrolled. A draft campaign enrolls its leads when someone launches it in EmailQo. No operation can launch a campaign or send email.

**EmailQo Trigger** starts a workflow on: new reply, reply classified, lead marked interested, contact bounced, contact unsubscribed, campaign completed and sender disconnected. It registers its webhook when the workflow is activated and removes it when it's deactivated. Every delivery's signature is checked, and forged requests are rejected.

## Compatibility

Built against n8n 1.x and 2.x node API version 1. No runtime dependencies.

## Resources

- [EmailQo API and webhook docs](https://emailqo.com/docs/api)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## License

MIT

## Development

The nodes use the [emailqo-sdk](https://www.npmjs.com/package/emailqo-sdk) API client, which the build bundles into `dist`, so the package has no runtime dependencies. Tests run against the SDK's in-memory mock of the API.

```bash
npm ci
npm run check
```

Releases are published to npm by the **Publish** workflow in GitHub Actions, with npm provenance.
