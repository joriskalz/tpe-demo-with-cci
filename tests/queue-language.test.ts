import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  callerSpeechLocale,
  queueLocale,
  queuePrompt,
  speechLocale,
} from '../server/queue-language.js'
test('call language selects both the queue and timeout prompt', () => {
  for (const language of ['en', 'en-GB', 'EN_us']) {
    assert.equal(queuePrompt('queue', language), 'queue-en')
    assert.equal(queuePrompt('unavailable', language), 'unavailable-en')
  }
  for (const language of [undefined, 'fr', 'de-DE']) {
    assert.equal(queuePrompt('queue', language), 'queue')
    assert.equal(queuePrompt('unavailable', language), 'kein-agent')
  }
  assert.equal(speechLocale('private/../../'), undefined)
})

test('caller speech selects the queue even when a German agent reports its own language', () => {
  const language = callerSpeechLocale(
    'Where is my order? My order number is one zero four two.',
  )
  assert.equal(queueLocale(undefined, language, 'de-DE'), 'en-GB')
  assert.equal(
    callerSpeechLocale('Bitte verbinden Sie mich mit einem Menschen.'),
    'de-DE',
  )
  assert.equal(callerSpeechLocale('1042'), undefined)
  assert.equal(queueLocale('de-DE', 'en-GB', 'de-DE'), 'en-GB')
  assert.equal(queueLocale('en-GB', 'de-DE', 'en-GB'), 'de-DE')
  assert.equal(queueLocale('en-GB', undefined, 'de-DE'), 'en-GB')
})
