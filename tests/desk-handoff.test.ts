import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findDeskCall, rememberServerId } from '../server/desk-handoff.js'
test('an invite reference and every observed ACS server ID resolve only their live call', () => {
  const make = (id: string) => ({
    id,
    state: 'inviting',
    serverCallIds: new Set<string>(),
  })
  const a = make('first'),
    b = make('second')
  const calls = new Map([
    [a.id, a],
    [b.id, b],
  ])
  rememberServerId(a.serverCallIds, 'initial')
  rememberServerId(a.serverCallIds, 'conference')
  rememberServerId(b.serverCallIds, 'other')
  assert.equal(findDeskCall(calls, { handoffId: 'first' }), a)
  for (const id of a.serverCallIds)
    assert.equal(findDeskCall(calls, { serverCallId: id }), a)
  for (const query of [
    {},
    { serverCallId: '' },
    { handoffId: 'stale', serverCallId: 'other' },
  ])
    assert.equal(findDeskCall(calls, query), undefined)
  rememberServerId(b.serverCallIds, 'YWJj+/8=')
  assert.equal(findDeskCall(calls, { serverCallId: 'YWJj-_8' }), b)
  a.state = 'ended'
  assert.equal(findDeskCall(calls, { handoffId: a.id }), undefined)
})
