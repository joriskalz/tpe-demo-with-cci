// Run in Azure with the app's managed identity. --handoff uses synthetic speech and no phone call.
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { CciCredentials, readCciConfig } from './cci/config.js'
import {
  CciConnector,
  type CciOutcome,
  type CciTranscript,
} from './cci/connector.js'
const cfg = readCciConfig()
if (!cfg) throw Error('CCI configuration incomplete.')
const credentials = new CciCredentials(cfg)
const connector = new CciConnector({
  channelUrl: cfg.channelUrl,
  token: () => credentials.token(),
})
const probeAni = process.argv.includes('--ani') ? process.env.PROBE_ANI : undefined
if (process.argv.includes('--ani') && !probeAni) throw Error('Set PROBE_ANI for caller recognition tests.')
const handoff = process.argv.includes('--handoff')
let lastAudio = 0
let outcome: CciOutcome | undefined
connector.on('audio', () => {
  lastAudio = Date.now()
})
connector.on('outcome', (value: CciOutcome) => {
  outcome = value
})
if (handoff)
  connector.on('transcript', (line: CciTranscript) =>
    console.info(line.speaker, line.text),
  )
async function waitForSpeech(after: number) {
  const until = Date.now() + 65000
  while (!outcome && Date.now() < until) {
    if (lastAudio > after && (!handoff || Date.now() - lastAudio > 1100)) return
    await wait(80)
  }
  throw Error(
    'No complete response: ' + (outcome?.reason || outcome?.kind || 'timeout'),
  )
}
async function say(name: string) {
  const pcm = await readFile('tests/voice/' + name + '.pcm')
  for (let offset = 0; offset < pcm.length && !outcome; offset += 640) {
    const frame = Buffer.alloc(640)
    pcm.copy(frame, 0, offset, Math.min(offset + 640, pcm.length))
    connector.pushAudio(frame)
    await wait(20)
  }
}
try {
  await connector.open({
    entryPoint: 'Voice test',
    ...(probeAni
      ? { ani: probeAni, caseId: randomUUID() }
      : { caseId: 'synthetic-order-probe' }),
    serviceQueue: 'service-desk',
  })
  await waitForSpeech(0)
  console.log('Received CCI greeting audio')
  if (handoff) {
    const before = Date.now()
    await say('query')
    await waitForSpeech(before)
    await say('escalate')
    for (let i = 0; !outcome && i < 400; i++) await wait(100)
    console.log('Synthetic outcome', JSON.stringify(outcome))
    if (
      outcome?.kind !== 'transfer' ||
      !outcome.context?.HandoffSummary ||
      !outcome.context.TransferIntent ||
      (process.env.EXPECTED_BOT_SCHEMA &&
        outcome.context.va_BotName !== process.env.EXPECTED_BOT_SCHEMA)
    )
      throw Error('Unexpected agent or missing handoff summary or intent')
  }
} finally {
  connector.close()
}
