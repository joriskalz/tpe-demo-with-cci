import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'

test('Event Grid validation requires the delivery secret and the frontend receives only public settings', async () => {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = (listener.address() as AddressInfo).port
  await new Promise<void>(resolve => listener.close(() => resolve()))
  const base = 'http://127.0.0.1:' + port
  const worker = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], {
    env: { ...process.env, PORT: String(port), EVENT_GRID_SECRET: 'only-for-this-test', TENANT_ID: 'demo', ACS_CONNECTION_STRING: '' },
    stdio: 'ignore'
  })
  try {
    let status = 0
    for (let i = 0; !status && i < 80; i++) {
      try { status = (await fetch(base + '/api/health')).status }
      catch { await new Promise(resolve => setTimeout(resolve, 100)) }
    }
    assert.equal(status, 200)
    const config = await (await fetch(base + '/api/softphone')).json()
    assert.equal(config.tenantId, 'demo')
    assert.ok(!JSON.stringify(config).includes('only-for-this-test'))
    const body = JSON.stringify([{ eventType: 'Microsoft.EventGrid.SubscriptionValidationEvent', data: { validationCode: 'challenge' } }])
    const send = (key: string) => fetch(base + '/api/incoming', { method: 'POST', headers: { 'content-type': 'application/json', 'x-demo-delivery': key }, body })
    assert.equal((await send('incorrect')).status, 401)
    assert.deepEqual(await (await send('only-for-this-test')).json(), { validationResponse: 'challenge' })
  } finally { worker.kill() }
})
