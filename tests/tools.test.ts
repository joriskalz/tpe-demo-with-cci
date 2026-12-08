import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import express from 'express'
import type { AddressInfo } from 'node:net'
import { serveTools } from '../server/tools.js'
test('MCP looks up callers by call reference and preserves the five business tools', async () => {
  const app = express()
    .use(express.json())
    .post('/mcp/service', (req, res) =>
      serveTools(req, res, async (id) =>
        id === 'deafbeef-0000-4000-8000-000000000001'
          ? 'Liv Sommer'
          : undefined,
      ),
    )
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const call = async (method: string, params: object = {}) => {
    const res = await fetch(
      'http://127.0.0.1:' +
        (server.address() as AddressInfo).port +
        '/mcp/service',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      },
    )
    assert.equal(res.status, 200)
    return (await res.json()).result
  }
  try {
    assert.equal((await call('tools/list')).tools.length, 6)
    const caller = async (caseId: string) =>
      JSON.parse(
        (
          await call('tools/call', {
            name: 'lookup_caller',
            arguments: { caseId },
          })
        ).content[0].text,
      )
    assert.deepEqual(await caller('deafbeef-0000-4000-8000-000000000001'), {
      known: true,
      name: 'Liv Sommer',
    })
    assert.deepEqual(await caller('deafbeef-0000-4000-8000-000000000002'), {
      known: false,
    })
    const lookup = (reference: string) =>
      call('tools/call', { name: 'get_order_status', arguments: { reference } })
    assert.match((await lookup('1042')).content[0].text, /transit/)
    assert.equal((await lookup('unknown')).isError, true)
    assert.equal((await lookup('constructor')).isError, true)
  } finally {
    server.close()
  }
})
