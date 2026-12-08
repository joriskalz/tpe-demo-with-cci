/** Server-only configuration and token source for the CCI Universal Connector. */
import { ManagedIdentityCredential } from '@azure/identity'

export type CciConfig = {
  tenantId: string
  clientId: string
  principalId: string
  clientSecret: string
  managedIdentityClientId?: string
  channelUrl: string
}
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Returns null unless every value is present and the channel is a Microsoft-provisioned URL. */
export function validateConnection(input: CciConfig): CciConfig | null {
  const config = {
    tenantId: input.tenantId.trim().toLowerCase(),
    clientId: input.clientId.trim().toLowerCase(),
    principalId: input.principalId.trim().toLowerCase(),
    clientSecret: input.clientSecret.trim(),
    managedIdentityClientId: input.managedIdentityClientId?.trim(),
    // The portal shows the endpoint with a trailing slash; the session ID is appended as a segment.
    channelUrl: input.channelUrl.trim().replace(/\/+$/, ''),
  }
  if (![config.tenantId, config.clientId, config.principalId].every((id) => guid.test(id)))
    return null
  if (!config.clientSecret && !guid.test(config.managedIdentityClientId || '')) return null
  try {
    const url = new URL(config.channelUrl)
    // The operator provides this URL, but a typo must never send the bearer token elsewhere.
    if (
      url.protocol !== 'wss:' ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^[a-z0-9-]+\.api\.(?:eu|de|fr|se|no|uk|ch)\.contactcenterai\.powerplatform\.com$/.test(url.hostname) ||
      !/^\/connector\/universal\/api\/v1\/ws\/[0-9a-f-]{36}\/[a-zA-Z0-9_-]+$/i.test(url.pathname)
    )
      return null
  } catch {
    return null
  }
  return config
}

/** The connection from the server environment, used by local test sessions. */
export function readCciConfig(env: NodeJS.ProcessEnv = process.env): CciConfig | null {
  const value = (name: string) => env[name] || ''
  return validateConnection({
    tenantId: value('CCI_TENANT_ID'),
    clientId: value('CCI_CLIENT_ID'),
    principalId: value('CCI_SERVICE_PRINCIPAL_ID'),
    clientSecret: value('CCI_CLIENT_SECRET'),
    managedIdentityClientId: value('CCI_MANAGED_IDENTITY_CLIENT_ID'),
    channelUrl: value('CCI_CHANNEL_URL'),
  })
}

/** OAuth client-credentials token issued by the Power Platform tenant, cached until near expiry. */
export class CciCredentials {
  private cached?: { token: string; expiresAt: number }
  private pending?: Promise<string>
  constructor(
    private config: CciConfig,
    private request: typeof fetch = fetch,
  ) {}
  invalidate() {
    this.cached = undefined
  }
  token(): Promise<string> {
    if (this.cached && this.cached.expiresAt > Date.now() + 60_000)
      return Promise.resolve(this.cached.token)
    this.pending ??= this.acquire().finally(() => {
      this.pending = undefined
    })
    return this.pending
  }
  private async acquire() {
    const c = this.config
    const authentication: Record<string, string> = {}
    if (c.managedIdentityClientId) {
      const identity = new ManagedIdentityCredential({ clientId: c.managedIdentityClientId })
      const assertion = await identity.getToken('api://AzureADTokenExchange/.default')
      authentication.client_assertion_type = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
      authentication.client_assertion = assertion.token
    } else {
      authentication.client_secret = c.clientSecret
    }
    const response = await this.request(
      `https://login.microsoftonline.com/${c.tenantId}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: c.clientId,
          ...authentication,
          // The connector validates the audience against the registered application itself.
          scope: `${c.clientId}/.default`,
        }),
        signal: AbortSignal.timeout(12_000),
        redirect: 'error',
      },
    )
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(
        `Microsoft Entra rejected the connector credential (HTTP ${response.status}).`,
      )
    }
    const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown }
    if (typeof body.access_token !== 'string' || typeof body.expires_in !== 'number')
      throw new Error('Microsoft Entra returned an invalid token response.')
    let claims: Record<string, unknown> = {}
    try {
      claims = JSON.parse(Buffer.from(body.access_token.split('.')[1]!, 'base64url').toString())
    } catch {
      /* Reported below as a mismatch. */
    }
    // CCI rejects any other object ID with HTTP 401; fail here with a clearer message.
    if (claims.oid !== c.principalId || claims.aud !== c.clientId)
      throw new Error('The connector token does not match the configured service principal.')
    this.cached = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 }
    return body.access_token
  }
}
