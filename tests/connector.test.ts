import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { WebSocketServer } from 'ws'
import { readCciConfig } from '../server/cci/config'
import {
  CciConnector,
  handoffContext,
  plainText,
  type CciOutcome,
} from '../server/cci/connector'

const org = randomUUID()
const env = {
  CCI_TENANT_ID: randomUUID(),
  CCI_CLIENT_ID: randomUUID(),
  CCI_SERVICE_PRINCIPAL_ID: randomUUID(),
  CCI_CLIENT_SECRET: randomUUID(),
  CCI_CHANNEL_URL: `wss://${org}.api.eu.contactcenterai.powerplatform.com/connector/universal/api/v1/ws/${org}/${randomUUID()}/`,
}

test('configuration accepts the portal endpoint and strips its trailing slash', () => {
  const config = readCciConfig(env)
  assert.ok(config)
  assert.ok(!config.channelUrl.endsWith('/'))
})

test('configuration rejects incomplete values and foreign hosts', () => {
  assert.equal(readCciConfig({ ...env, CCI_CLIENT_SECRET: '' }), null)
  assert.equal(readCciConfig({ ...env, CCI_SERVICE_PRINCIPAL_ID: 'nope' }), null)
  for (const url of [
    env.CCI_CHANNEL_URL.replace('wss:', 'ws:'),
    env.CCI_CHANNEL_URL.replace('.api.eu.', '.api.us.'),
    env.CCI_CHANNEL_URL.replace('powerplatform.com', 'powerplatform.com.example.org'),
    `${env.CCI_CHANNEL_URL}?x=1`,
    'wss://example.org/connector/universal/api/v1/ws/a/b',
  ])
    assert.equal(readCciConfig({ ...env, CCI_CHANNEL_URL: url }), null, url)
})

test('agent transcripts lose their SSML markup', () => {
  assert.equal(plainText('<speak><voice name="x">Hi &amp; welcome</voice></speak>'), 'Hi & welcome')
  assert.equal(plainText('a < b'), 'a < b')
})

test('handoff context keeps bounded string values only', () => {
  assert.deepEqual(handoffContext({ a: 'x', b: 1, c: null, d: 'y'.repeat(5000) }), {
    a: 'x',
    d: 'y'.repeat(256),
  })
  assert.deepEqual(handoffContext({
    'dialogContext.additionalContextItems.HandoffSummary': 'Parcel on its way',
    'dialogContext.additionalContextItems.TransferIntent': 'delivery', TransferIntent: 'order',
  }),{ HandoffSummary:'Parcel on its way', TransferIntent:'order' })
  assert.deepEqual(handoffContext(undefined), {})
  assert.deepEqual(handoffContext(['a']), {})
})

/** A stand-in connector that acknowledges the session and then plays the given events. */
async function fakeConnector(events: (sessionId: string) => object[]) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await once(server, 'listening')
  const seen: { authorization?: string; open?: Record<string, unknown> } = {}
  server.on('connection', (ws, request) => {
    seen.authorization = request.headers.authorization
    const sessionId = request.url!.split('/').pop()!
    ws.on('message', (data) => {
      const m = JSON.parse(data.toString())
      if (m.name !== 'session.open') return
      seen.open = m.value
      const send = (name: string, value: object, extra = {}) =>
        ws.send(JSON.stringify({ type: 'event', id: `${name}-1`, name, value, ...extra }))
      send('session.opened', { sessionId, requestId: request.headers['request-id'] })
      for (const event of events(sessionId)) ws.send(JSON.stringify(event))
    })
  })
  const { port } = server.address() as { port: number }
  return { url: `ws://127.0.0.1:${port}/ws/org/channel`, seen, close: () => server.close() }
}

test('a transfer delivers transcript, interrupt and the handoff context', async () => {
  const fake = await fakeConnector(() => [
    {
      type: 'event',
      id: 't1',
      name: 'speech.transcript',
      value: { origin: 'agent', text: '<speak>Hello</speak>' },
    },
    { type: 'event', id: 'u1', name: 'request.update', value: { state: 'detected' } },
    {
      type: 'event',
      id: 'x1',
      name: 'call.transfer',
      value: {
        contextVariables: {
          'dialogContext.additionalContextItems.TransferIntent': 'billing',
          'dialogContext.additionalContextItems.HandoffSummary': 'Invoice question',
          ignored: 42,
        },
      },
    },
  ])
  try {
    const connector = new CciConnector({ channelUrl: fake.url, token: async () => 'token-1' })
    const lines: unknown[] = []
    let interrupts = 0
    connector.on('transcript', (line) => lines.push(line))
    connector.on('interrupt', () => interrupts++)
    const outcome = once(connector, 'outcome') as Promise<[CciOutcome]>
    await connector.open({ customerName: 'Alex' })
    const [result] = await outcome
    assert.equal(fake.seen.authorization, 'Bearer token-1')
    assert.deepEqual(fake.seen.open, {
      sessionType: 'audio',
      audioFormat: 'pcm16k',
      contextVariables: { customerName: 'Alex' },
    })
    assert.deepEqual(lines, [{ id: 't1', speaker: 'agent', text: 'Hello' }])
    assert.equal(interrupts, 1)
    assert.deepEqual(result, {
      kind: 'transfer',
      context: {
        TransferIntent: 'billing',
        HandoffSummary: 'Invoice question',
      },
    })
  } finally {
    fake.close()
  }
})

test('a failed dialog is reported as a failure without context', async () => {
  const fake = await fakeConnector(() => [
    { type: 'event', id: 'f1', name: 'dialog.failed', value: {} },
  ])
  try {
    const connector = new CciConnector({ channelUrl: fake.url, token: async () => 't' })
    const outcome = once(connector, 'outcome') as Promise<[CciOutcome]>
    await connector.open()
    const [result] = await outcome
    assert.equal(result.kind, 'failed')
    assert.equal(result.context, undefined)
  } finally {
    fake.close()
  }
})
