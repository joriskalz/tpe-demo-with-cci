import assert from 'node:assert/strict'
import { test } from 'node:test'
import { observeParticipants } from '../server/roster.js'
const phone = '+' + '1'.repeat(3)
const caller = { rawId: '4:' + phone, phoneNumber: { value: phone } }
const agent = { rawId: '8:orgid:demo', microsoftTeamsUser: { userId: 'demo' } }
test('only a fresh roster that loses a previously joined participant ends the call', () => {
  for (const remaining of [caller, agent]) {
    const roster = { sequence: -1, callerSeen: false, agentSeen: false }
    const update = (n: number, list: (typeof caller)[] | { rawId: string }[]) =>
      observeParticipants(
        roster,
        list.map((identifier) => ({ identifier })),
        n,
        caller,
        'demo',
      )
    assert.equal(update(1, [])?.departed, false)
    assert.equal(update(2, [caller])?.departed, false)
    assert.equal(update(4, [agent, caller])?.departed, false)
    assert.equal(update(3, []), undefined)
    assert.equal(update(5, [remaining])?.departed, true)
  }
})
