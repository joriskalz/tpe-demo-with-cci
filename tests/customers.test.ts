import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizePhone, callerAni, customerName } from '../server/customers.js'

test('the desk and the ACS caller use the same international number', () => {
  const subscriber = '0'.repeat(6)
  const ani = '+1' + subscriber
  assert.equal(normalizePhone(' 001 (' + subscriber.slice(0, 3) + ') ' + subscriber.slice(3) + ' '), ani)
  assert.equal(callerAni({ phoneNumber: { value: ani } }), ani)
  assert.equal(callerAni({ rawId: '4:' + ani }), ani)
  for (const number of [
    'unknown',
    'anonymous',
    subscriber,
    '+0000',
    '123+456',
  ]) {
    assert.equal(normalizePhone(number), undefined)
  }
  assert.equal(callerAni({ rawId: '8:orgid:123' }), undefined)
  assert.equal(
    callerAni({ rawId: '4:' + ani, phoneNumber: { value: 'anonymous' } }),
    undefined,
  )
  assert.equal(customerName('  Zoë O’Neill  '), 'Zoë O’Neill')
  for (const name of ['', '   ', 'a'.repeat(101), 'line\nbreak'])
    assert.equal(customerName(name), undefined)
})
