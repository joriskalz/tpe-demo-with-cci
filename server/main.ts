import { callLimitMs, saveDeadline, forgetDeadline, recoverDeadlines } from './call-deadline.js'
import {
  handoffHeader,
  findDeskCall,
  rememberServerId,
} from './desk-handoff.js'
import {
  callerAni,
  customerName,
  findCustomer,
  normalizePhone,
  saveCustomer,
} from './customers.js'
import {
  issueBrowserCaller,
  browserCallerFor,
  releaseBrowserCaller,
  type BrowserCaller,
} from './browser-callers.js'
import {
  callerSpeechLocale,
  queueLocale,
  queuePrompt,
  speechLocale,
} from './queue-language.js'
import { serveTools } from './tools.js'
import {
  observeParticipants,
  type ParticipantId,
  type Roster,
} from './roster.js'
import {
  createIdentifierFromRawId,
  type CommunicationIdentifier,
} from '@azure/communication-common'
import express from 'express'
import { createServer } from 'node:http'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { WebSocket, WebSocketServer } from 'ws'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import {
  CallAutomationClient,
  createOutboundAudioData,
  createOutboundStopAudioData,
} from '@azure/communication-call-automation'
import { CciConnector, type CciOutcome } from './cci/connector.js'
import { CciCredentials, readCciConfig } from './cci/config.js'

const env = process.env
const app = express()
const http = createServer(app)
const sockets = new WebSocketServer({ noServer: true, maxPayload: 128000 })
const client = env.ACS_CONNECTION_STRING
  ? new CallAutomationClient(env.ACS_CONNECTION_STRING)
  : undefined
const cci = readCciConfig()
const credentials = cci && new CciCredentials(cci)
const issuer = 'https://acscallautomation.communication.azure.com'
const keys = createRemoteJWKSet(new URL(issuer + '/calling/keys'))
async function authenticate(header?: string) {
  if (!header?.startsWith('Bearer ') || !env.ACS_RESOURCE_ID)
    throw Error('Unauthorized')
  await jwtVerify(header.slice(7), keys, {
    issuer,
    audience: env.ACS_RESOURCE_ID,
    algorithms: ['RS256'],
  })
}
function matches(actual: string | undefined, expected: string | undefined) {
  if (!actual || !expected) return false
  const a = Buffer.from(actual),
    b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}
interface Session {
  id: string
  eventId: string
  endsAt: number
  limitTimer?: NodeJS.Timeout
  savedDeadline?: Promise<unknown>
  connection?: string
  mode: 'agent' | 'tone' | 'cci'
  state: 'active' | 'inviting' | 'human' | 'unavailable' | 'ending' | 'ended'
  serverCallIds: Set<string>
  accepted?: boolean
  handoffDelivered?: boolean
  caller: ParticipantId
  roster: Roster
  spokenLanguage?: string
  browserCaller?: BrowserCaller
  customer?: string
  directoryRead?: Promise<string | undefined>
  held: boolean
  changingHold?: boolean
  context: Record<string, string>
  output: Record<string, string>
  timer?: NodeJS.Timeout
  socket?: WebSocket
  connector?: CciConnector
}
const calls = new Map<string, Session>()
const arrivals = new Map<string, string>()
// This desk is assigned to one configured Teams user. Keep only that user's last answered handoff.
let lastHandoff:
  | { agentId: string; endedAt: number; context: Record<string, string> }
  | undefined
let expiry: NodeJS.Timeout | undefined
let latestDeskCall: string | undefined
function startDeskCall(id: string) {
  latestDeskCall = id
  clearTimeout(expiry)
  lastHandoff = undefined
}
// Store the result on the call so that MCP and the desk refer to the same caller.
function resolveCustomer(s: Session): Promise<string | undefined> {
  const phone = s.context.ani || s.browserCaller?.demoNumber
  if (!phone) return Promise.resolve(undefined)
  if (!s.directoryRead) {
    const read = findCustomer(phone)
      .then((name) => {
        if (s.directoryRead === read) s.customer = name
        return s.customer
      })
      .catch((error) => {
        if (s.directoryRead === read) s.directoryRead = undefined
        throw error
      })
    s.directoryRead = read
  }
  return s.directoryRead
}
function deskContext(s: Session) {
  // Only the original ACS event and the desk's directory may supply caller identity.
  const {
    ani: _ani,
    demoCallerNumber: _demo,
    browserCallId: _browser,
    CustomerName: _name,
    ...other
  } = s.output
  return {
    ...s.context,
    ...other,
    ...(s.browserCaller ? { browserCallId: s.browserCaller.id } : {}),
    ...(s.customer ? { CustomerName: s.customer } : {}),
  }
}
function bindConnection(s: Session, connection: string) {
  if (!connection || s.connection || s.state === 'ended') return
  s.connection = connection
  s.limitTimer = setTimeout(() => {
    console.info('Call duration limit reached', s.id)
    void terminate(s)
  }, Math.max(0, s.endsAt - Date.now())).unref()
  s.savedDeadline = saveDeadline(connection, s.endsAt)?.catch(() => {
    console.warn('Could not persist call deadline', s.id)
    void terminate(s)
  })
}
function finish(s: Session) {
  if (s.state === 'ended') return
  clearTimeout(s.limitTimer)
  if (s.connection) {
    const connection = s.connection
    void s.savedDeadline?.then(() => forgetDeadline(connection))
  }
  clearTimeout(s.timer)
  if (
    s.accepted &&
    env.AGENT_OBJECT_ID &&
    latestDeskCall === (s.browserCaller?.id || s.id)
  ) {
    lastHandoff = {
      agentId: env.AGENT_OBJECT_ID,
      endedAt: Date.now(),
      context: deskContext(s),
    }
    clearTimeout(expiry)
    expiry = setTimeout(() => {
      lastHandoff = undefined
    }, 10 * 60_000).unref()
  }
  console.info('Call finished', s.id)
  if (s.browserCaller)
    void releaseBrowserCaller(s.browserCaller.id).catch(() => undefined)
  s.state = 'ended'
  calls.delete(s.id)
  s.connector?.close()
  s.socket?.close()
  setTimeout(() => arrivals.delete(s.eventId), 86_400_000).unref()
}
function audio(file: string) {
  return {
    kind: 'fileSource' as const,
    url: new URL('/audio/' + file + '.wav', env.PUBLIC_ORIGIN).href,
  }
}
async function terminate(s: Session) {
  if (s.state === 'ended' || s.state === 'ending' || !s.connection || !client)
    return
  clearTimeout(s.timer)
  s.state = 'ending'
  s.connector?.close()
  const conn = client.getCallConnection(s.connection)
  const attempt = async () => {
    if (!calls.has(s.id)) return
    try {
      await conn.hangUp(true)
      finish(s)
    } catch (e) {
      if ((e as { statusCode?: number }).statusCode === 404) return finish(s)
      console.warn('Retrying ACS hangup', s.id)
      s.timer = setTimeout(() => void attempt(), 3000).unref()
    }
  }
  await attempt()
}
async function joined(s: Session) {
  if (s.state !== 'inviting' || !s.connection || !client) return
  clearTimeout(s.timer)
  s.state = 'human'
  s.accepted = true
  await client
    .getCallConnection(s.connection)
    .getCallMedia()
    .cancelAllOperations()
    .catch(() => undefined)
}
async function unavailable(s: Session) {
  if (s.state !== 'inviting' || !s.connection || !client) return
  clearTimeout(s.timer)
  s.state = 'unavailable'
  s.timer = setTimeout(() => void terminate(s), 12000).unref()
  try {
    await client
      .getCallConnection(s.connection)
      .getCallMedia()
      .playToAll([audio(queuePrompt('unavailable', s.context.language))], {
        interruptCallMediaOperation: true,
        operationContext: 'unavailable',
      })
  } catch {
    await terminate(s)
  }
}
async function invite(s: Session) {
  if (!s.connection || !client || s.state !== 'active') return
  s.state = 'inviting'
  const connection = client.getCallConnection(s.connection)
  if (s.mode !== 'agent') {
    s.connector?.close()
    await connection
      .getCallMedia()
      .stopMediaStreaming()
      .catch(() => undefined)
    s.socket?.close()
  }
  if (s.state !== 'inviting') return
  try {
    await connection
      .getCallMedia()
      .playToAll([audio(queuePrompt('queue', s.context.language))], {
        loop: true,
        operationContext: 'queue',
      })
      .catch(() => undefined)
    if (s.state !== 'inviting') return
    s.timer = setTimeout(() => void unavailable(s), 45000).unref()
    await connection.addParticipant(
      {
        customCallingContext: [
          { kind: 'voip', key: handoffHeader, value: s.id },
        ],
        targetParticipant: {
          userId: env.AGENT_OBJECT_ID!,
          tenantId: env.TENANT_ID!,
          resourceId: env.ACS_RESOURCE_ID!,
        },
      },
      { invitationTimeoutInSeconds: 35, operationContext: 'agent' },
    )
  } catch {
    await unavailable(s)
  }
}
app.disable('x-powered-by')
app.use(express.json({ limit: '256kb' }))
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }))
app.get('/api/softphone', (_req, res) =>
  res.json({
    tenantId: env.TENANT_ID,
    clientId: env.SOFTPHONE_CLIENT_ID,
    resourceEndpoint: env.ACS_ENDPOINT,
  }),
)
app.post('/mcp/service', async (req, res) => {
  if (!matches(req.get('x-mcp-api-key'), env.MCP_API_KEY)) {
    res.sendStatus(401)
    return
  }
  await serveTools(req, res, async (caseId) => {
    const call = calls.get(caseId)
    return call?.state === 'active' && call.mode === 'cci'
      ? resolveCustomer(call)
      : undefined
  })
})
const loginIssuer =
  'https://login.microsoftonline.com/' + env.TENANT_ID + '/v2.0'
const deskKeys = createRemoteJWKSet(
  new URL(
    'https://login.microsoftonline.com/' +
      env.TENANT_ID +
      '/discovery/v2.0/keys',
  ),
)
app.post('/api/desk/:action', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const { payload } = await jwtVerify(
      (req.get('authorization') || '').replace(/^Bearer /, ''),
      deskKeys,
      {
        issuer: loginIssuer,
        audience: env.SOFTPHONE_CLIENT_ID,
        algorithms: ['RS256'],
      },
    )
    if (
      !env.AGENT_OBJECT_ID ||
      payload.oid !== env.AGENT_OBJECT_ID ||
      payload.azp !== env.SOFTPHONE_CLIENT_ID ||
      !String(payload.scp).split(' ').includes('AgentDesk.Access')
    )
      throw Error()
  } catch {
    res.sendStatus(401)
    return
  }
  const action = req.params.action
  if (action === 'caller-token') {
    const phone = normalizePhone(req.body?.demoNumber)
    if (req.body?.demoNumber && !phone) {
      res.sendStatus(400)
      return
    }
    try {
      const ticket = await issueBrowserCaller(
        speechLocale(req.body?.language) || 'de-DE',
        phone,
      )
      startDeskCall(ticket.id)
      res.json(ticket)
    } catch {
      res.sendStatus(503)
    }
    return
  }
  if (action === 'caller-deadline') {
    const session = [...calls.values()].find(call => call.browserCaller && call.browserCaller.id === req.body?.id)
    res.json({ remainingMs: session ? Math.max(0, session.endsAt - Date.now()) : null })
    return
  }
  if (action === 'release-caller') {
    try {
      await releaseBrowserCaller(req.body?.id)
      res.sendStatus(204)
    } catch {
      res.sendStatus(503)
    }
    return
  }
  if (action === 'save-customer') {
    const phone = normalizePhone(req.body?.phone)
    const name = customerName(req.body?.name)
    if (!phone || !name) {
      res.sendStatus(400)
      return
    }
    try {
      await saveCustomer(phone, name)
      for (const call of calls.values()) {
        if ((call.context.ani || call.browserCaller?.demoNumber) === phone) {
          call.customer = name
          call.directoryRead = Promise.resolve(name)
        }
      }
      res.sendStatus(204)
    } catch {
      res.sendStatus(503)
    }
    return
  }
  if (action === 'last-handoff') {
    const last =
      lastHandoff?.agentId === env.AGENT_OBJECT_ID ? lastHandoff : undefined
    res.json(
      last
        ? { context: last.context, endedAt: last.endedAt }
        : { context: null },
    )
    return
  }
  const s = findDeskCall(calls, req.body || {})
  if (!s || !client || !s.connection) {
    res.sendStatus(404)
    return
  }
  if (action === 'end') {
    await terminate(s)
    res.sendStatus(204)
    return
  }
  if (action === 'hold' || action === 'resume') {
    if (s.changingHold || s.state !== 'human') {
      res.sendStatus(409)
      return
    }
    const target: CommunicationIdentifier | undefined = s.caller.phoneNumber
      ?.value
      ? { phoneNumber: s.caller.phoneNumber.value, rawId: s.caller.rawId }
      : s.caller.rawId
        ? createIdentifierFromRawId(s.caller.rawId)
        : undefined
    if (!target) {
      res.sendStatus(409)
      return
    }
    s.changingHold = true
    try {
      const media = client.getCallConnection(s.connection).getCallMedia()
      if (action === 'hold' && !s.held)
        await media.hold(target, {
          playSource: audio('hold'),
          operationContext: 'desk-hold',
        })
      if (action === 'resume' && s.held)
        await media.unhold(target, { operationContext: 'desk-resume' })
      s.held = action === 'hold'
    } catch {
      res.sendStatus(502)
      return
    } finally {
      s.changingHold = false
    }
  } else if (action !== 'handoff') {
    res.sendStatus(404)
    return
  }
  if (
    action === 'handoff' &&
    (s.context.ani || s.browserCaller?.demoNumber) &&
    !s.directoryRead
  )
    await resolveCustomer(s).catch(() => undefined)
  if (action === 'handoff' && !s.handoffDelivered) {
    s.handoffDelivered = true
    console.info('Desk handoff delivered', s.id, {
      via: req.body.handoffId ? 'invitation' : 'serverCallId',
      hasSummary: !!(
        s.output.HandoffSummary || s.output['dialogContext.va_AgentMessage']
      ),
    })
  }
  res.json({ context: deskContext(s), held: s.held, remainingMs: Math.max(0, s.endsAt - Date.now()) })
})
app.post('/api/incoming', async (req, res) => {
  if (!matches(req.get('x-demo-delivery'), env.EVENT_GRID_SECRET)) {
    res.sendStatus(401)
    return
  }
  if (!Array.isArray(req.body)) {
    res.sendStatus(400)
    return
  }
  for (const event of req.body) {
    if (event.eventType === 'Microsoft.EventGrid.SubscriptionValidationEvent') {
      res.json({ validationResponse: event.data.validationCode })
      return
    }
    if (
      event.eventType !== 'Microsoft.Communication.IncomingCall' ||
      !env.RESOURCE_ACCOUNT_ID ||
      event.data?.to?.rawId?.toLowerCase() !==
        '28:orgid:' + env.RESOURCE_ACCOUNT_ID.toLowerCase()
    )
      continue
    if (!client || !env.PUBLIC_ORIGIN || !env.AGENT_OBJECT_ID) {
      res.sendStatus(503)
      return
    }
    if (arrivals.has(event.id)) continue
    const mode =
      env.CALL_MODE === 'cci'
        ? 'cci'
        : env.CALL_MODE === 'tone'
          ? 'tone'
          : 'agent'
    if (mode === 'cci' && (!cci || !credentials)) {
      res.sendStatus(503)
      return
    }
    const id = randomUUID()
    const browserCaller = browserCallerFor(event.data.from)
    const ani = callerAni(event.data.from)
    const s: Session = {
      id,
      eventId: event.id,
      endsAt: Date.now() + callLimitMs,
      mode,
      state: 'active',
      caller: event.data.from || {},
      browserCaller,
      serverCallIds: new Set<string>(),
      roster: { sequence: -1, callerSeen: false, agentSeen: false },
      held: false,
      output: {},
      context: {
        ...(ani ? { ani } : {}),
        caseId: id,
        language: browserCaller?.language || 'de-DE',
        ...(browserCaller?.demoNumber
          ? { demoCallerNumber: browserCaller.demoNumber }
          : {}),
        entryPoint: browserCaller
          ? 'Browser via Teams Phone'
          : 'Teams Phone',
        serviceQueue: 'service-desk',
      },
    }
    rememberServerId(s.serverCallIds, event.data.serverCallId)
    startDeskCall(browserCaller?.id || s.id)
    calls.set(s.id, s)
    if (ani || browserCaller?.demoNumber)
      void resolveCustomer(s).catch(() =>
        console.warn('Customer directory unavailable', s.id),
      )
    arrivals.set(event.id, s.id)
    try {
      const base = new URL(env.PUBLIC_ORIGIN)
      const media = new URL('/api/media/' + s.id, base)
      media.protocol = 'wss:'
      const result = await client.answerCall(
        event.data.incomingCallContext,
        new URL('/api/callback/' + s.id, base).href,
        {
          mediaStreamingOptions:
            mode === 'agent'
              ? undefined
              : {
                  transportType: 'websocket',
                  transportUrl: media.href,
                  contentType: 'audio',
                  audioChannelType: 'mixed',
                  audioFormat: 'Pcm16KMono',
                  enableBidirectional: true,
                  startMediaStreaming: true,
                },
        },
      )
      bindConnection(s, result.callConnectionProperties.callConnectionId!)
      rememberServerId(
        s.serverCallIds,
        result.callConnectionProperties.serverCallId,
      )
    } catch {
      if (s.connection) {
        await terminate(s)
        continue
      }
      finish(s)
      arrivals.delete(event.id)
      res.sendStatus(503)
      return
    }
  }
  res.sendStatus(200)
})
app.post('/api/callback/:id', async (req, res) => {
  try {
    await authenticate(req.get('authorization'))
  } catch {
    res.sendStatus(401)
    return
  }
  const s = calls.get(req.params.id)
  if (!s) {
    res.sendStatus(204)
    return
  }
  if (!Array.isArray(req.body)) {
    res.sendStatus(400)
    return
  }
  for (const event of req.body) {
    const id = event.data?.callConnectionId
    if (!id || (s.connection && s.connection !== id)) continue
    bindConnection(s, id)
    rememberServerId(s.serverCallIds, event.data.serverCallId)
    console.info('ACS', s.id, event.type)
    switch (event.type) {
      case 'Microsoft.Communication.CallConnected':
        if (s.mode === 'agent') await invite(s)
        break
      case 'Microsoft.Communication.ParticipantsUpdated': {
        if (!Array.isArray(event.data.participants)) break
        const update = observeParticipants(
          s.roster,
          event.data.participants,
          event.data.sequenceNumber,
          s.caller,
          env.AGENT_OBJECT_ID!.toLowerCase(),
        )
        if (typeof update?.customer?.isOnHold === 'boolean')
          s.held = update.customer.isOnHold
        if (update?.departed) await terminate(s)
        else if (update?.agent) await joined(s)
        break
      }
      case 'Microsoft.Communication.HoldFailed':
        if (event.data.operationContext === 'desk-hold') s.held = false
        if (event.data.operationContext === 'desk-resume') s.held = true
        break
      case 'Microsoft.Communication.AddParticipantSucceeded':
        await joined(s)
        break
      case 'Microsoft.Communication.AddParticipantFailed':
        await unavailable(s)
        break
      case 'Microsoft.Communication.PlayCompleted':
      case 'Microsoft.Communication.PlayFailed':
        if (
          s.state === 'unavailable' &&
          event.data?.operationContext === 'unavailable'
        )
          await terminate(s)
        break
      case 'Microsoft.Communication.CallDisconnected':
        finish(s)
        break
    }
  }
  res.sendStatus(204)
})
function attach(socket: WebSocket, s: Session) {
  s.socket = socket
  const send = (data: string) => {
    if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 256000)
      socket.send(data)
  }
  if (s.mode === 'cci' && cci && credentials) {
    const connector = new CciConnector({
      channelUrl: cci.channelUrl,
      token: () => credentials.token(),
      invalidateToken: () => credentials.invalidate(),
    })
    s.connector = connector
    connector.on('audio', (bytes: Buffer) =>
      send(createOutboundAudioData(bytes.toString('base64'))),
    )
    connector.on('transcript', ({ speaker, text }) => {
      if (speaker === 'caller') {
        const detected = callerSpeechLocale(text)
        if (detected) {
          s.spokenLanguage = detected
          s.context.language = detected
        }
      }
    })
    connector.on('interrupt', () => send(createOutboundStopAudioData()))
    connector.on('outcome', (outcome: CciOutcome) => {
      console.info('CCI', s.id, outcome.kind, {
        hasSummary: !!outcome.context?.HandoffSummary,
        hasIntent: !!outcome.context?.TransferIntent,
      })
      s.output = outcome.context || {}
      s.context.language = queueLocale(
        s.browserCaller?.language,
        s.spokenLanguage,
        s.output.ConversationLanguage,
      )
      if (outcome.kind === 'end') void terminate(s)
      else void invite(s)
    })
    const open = async () => {
      // The directory lookup has a bounded deadline. Include its result in the first greeting.
      const name = await resolveCustomer(s).catch(() => undefined)
      if (s.state === 'active' && socket.readyState === WebSocket.OPEN)
        await connector.open({
          ...s.context,
          ...(name ? { CustomerName: name } : {}),
        })
    }
    void open().catch(() => undefined)
  }
  let toneSamples = 0
  socket.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString())
      if (msg.kind !== 'AudioData') return
      if (s.mode === 'tone' && toneSamples < 8000) {
        const frame = Buffer.alloc(640)
        for (let i = 0; i < 320; i++, toneSamples++)
          frame.writeInt16LE(
            Math.round(
              3500 * Math.sin((2 * Math.PI * 440 * toneSamples) / 16000),
            ),
            i * 2,
          )
        send(createOutboundAudioData(frame.toString('base64')))
        if (toneSamples === 8000)
          setTimeout(() => void invite(s).catch(() => finish(s)), 700).unref()
      } else if (s.connector)
        s.connector.pushAudio(Buffer.from(msg.audioData.data, 'base64'))
    } catch {
      socket.close(1003)
    }
  })
  socket.on('error', () => socket.terminate())
  socket.on('close', () => {
    s.connector?.close()
    if (s.state === 'active') void invite(s).catch(() => finish(s))
  })
}
http.on('upgrade', (req, socket, head) => {
  const id = /^\/api\/media\/([\da-f-]+)$/.exec(req.url || '')?.[1]
  const session = id && calls.get(id)
  if (!session) {
    socket.destroy()
    return
  }
  void authenticate(req.headers.authorization)
    .then(() => {
      if (session.state !== 'active' || session.socket) {
        socket.destroy()
        return
      }
      const connectionId = req.headers['x-ms-call-connection-id']
      if (
        typeof connectionId === 'string' &&
        session.connection &&
        connectionId !== session.connection
      ) {
        socket.destroy()
        return
      }
      if (typeof connectionId === 'string') bindConnection(session, connectionId)
      sockets.handleUpgrade(req, socket, head, (ws) => attach(ws, session))
    })
    .catch(() => socket.destroy())
})
if (client) void recoverDeadlines(connection => client.getCallConnection(connection).hangUp(true))
app.use(express.static('dist'))
http.listen(Number(env.PORT || 8080))
