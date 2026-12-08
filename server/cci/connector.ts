import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { WebSocket } from 'ws'
type HandoffContext = Record<string, string>
type TranscriptLine = { id: string; speaker: 'caller' | 'agent'; text: string }

/** One 20 ms frame of 16 kHz, 16-bit mono PCM. */
export const PCM_FRAME_BYTES = 640
export type CciOutcome = {
  kind: 'transfer' | 'end' | 'failed'
  reason?: string
  /** Context variables the agent handed back; present for 'transfer' and 'end'. */
  context?: HandoffContext
}
export type CciTranscript = TranscriptLine

/** Keeps the string-valued context variables of a transfer or end event, within fixed bounds. */
export function handoffContext(value: unknown): HandoffContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  // CCI emits skill inputs both as plain names and under its dialog context namespace.
  // Prefer explicitly returned variables when both forms occur.
  const prefix = 'dialogContext.additionalContextItems.'
  const entries = Object.entries(value)
  const output = new Map<string, string>()
  for (const [raw, text] of [
    ...entries.filter(([k]) => !k.startsWith(prefix)),
    ...entries.filter(([k]) => k.startsWith(prefix)),
  ]) {
    const key = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw
    if (
      !key ||
      key.length > 64 ||
      typeof text !== 'string' ||
      output.has(key) ||
      output.size >= 50
    )
      continue
    output.set(key, text.slice(0, 256))
  }
  return Object.fromEntries(output)
}
type Phase =
  'idle' | 'connecting' | 'ready' | 'paused' | 'reconnecting' | 'closed'

/** Flat string map; limits follow the Universal Connector contract. */
export function checkContext(context: Record<string, string>) {
  const entries = Object.entries(context)
  if (
    entries.length > 50 ||
    entries.some(
      ([key, value]) => !key || key.length > 64 || value.length > 256,
    )
  )
    throw new Error('Context variables exceed the connector limits.')
  return context
}

/** Agent transcripts arrive as SSML; the page shows only the spoken words. */
export function plainText(text: string) {
  const entities: Record<string, string | undefined> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
  }
  return (/^\s*<speak[\s>]/i.test(text) ? text.replace(/<[^>]*>/g, ' ') : text)
    .replace(
      /&(amp|lt|gt|quot|apos);/g,
      (_, name: string) => entities[name] ?? '',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000)
}

/**
 * Server-side audio session with the CCI Universal Connector (Activity Protocol over WSS).
 * Emits: audio(Buffer), transcript(CciTranscript), interrupt(), outcome(CciOutcome).
 * The bearer token never leaves this process.
 */
export class CciConnector extends EventEmitter {
  readonly sessionId = randomUUID()
  private speakerId = randomUUID()
  private phase: Phase = 'idle'
  private socket?: WebSocket
  private audio: Buffer[] = []
  private timer?: ReturnType<typeof setTimeout>
  private deadline?: ReturnType<typeof setTimeout>
  private retry?: ReturnType<typeof setTimeout>
  private startedAt = 0
  private disconnectedAt = 0
  private sequence = 0
  private sampleOffset = -320
  private attempts = 0
  private terminal = false
  private context: Record<string, string> = {}
  private opened?: { resolve: () => void; reject: (error: Error) => void }
  constructor(
    private options: {
      channelUrl: string
      token: () => Promise<string>
      invalidateToken?: () => void
    },
  ) {
    super()
  }
  /** Context variables are set once here; the protocol has no later update. */
  open(context: Record<string, string> = {}) {
    if (this.phase !== 'idle')
      throw new Error('A connector session can be opened only once.')
    this.context = checkContext(context)
    this.phase = 'connecting'
    const opened = new Promise<void>((resolve, reject) => {
      this.opened = { resolve, reject }
    })
    void this.connect()
    return opened
  }
  private async connect() {
    let token: string
    try {
      token = await this.options.token()
    } catch (error) {
      return this.fail(
        error instanceof Error ? error.message : 'Authentication failed.',
      )
    }
    if (this.terminal) return
    // A new Request-ID per attempt; together with the session ID it prevents replay.
    const requestId = randomUUID()
    const ws = new WebSocket(`${this.options.channelUrl}/${this.sessionId}`, {
      headers: { Authorization: `Bearer ${token}`, 'Request-ID': requestId },
      handshakeTimeout: 10_000,
      maxPayload: 128_000,
      followRedirects: false,
    })
    this.socket = ws
    this.sequence = 0
    let upgradeStatus = 0
    let acknowledged = false
    clearTimeout(this.deadline)
    this.deadline = setTimeout(
      () => this.fail('The agent connection timed out.'),
      15_000,
    )
    ws.on('open', () => {
      if (this.terminal || this.socket !== ws) return ws.close()
      this.send('command', 'session.open', {
        sessionType: 'audio',
        audioFormat: 'pcm16k',
        contextVariables: this.context,
      })
    })
    ws.on('unexpected-response', (_request, response) => {
      upgradeStatus = response.statusCode || 500
      response.resume()
      if (upgradeStatus === 401) this.options.invalidateToken?.()
      ws.terminate()
    })
    ws.on('error', () => undefined) // 'close' follows and decides.
    ws.on('message', (data, binary) => {
      if (this.terminal || this.socket !== ws || binary) return
      try {
        const m = JSON.parse(data.toString())
        if (m.type !== 'event' || typeof m.name !== 'string') return
        if (m.name === 'session.opened') {
          if (acknowledged) return
          if (
            m.value?.sessionId !== this.sessionId ||
            m.value?.requestId !== requestId
          )
            throw new Error('mismatch')
          acknowledged = true
          clearTimeout(this.deadline)
          this.startedAt ||= performance.now()
          this.disconnectedAt = 0
          this.attempts = 0
          this.phase = m.value.startPaused ? 'paused' : 'ready'
          this.opened?.resolve()
          this.opened = undefined
          this.startPacing()
        } else if (!acknowledged) {
          return
        } else if (m.name === 'session.pause' || m.name === 'session.resume') {
          this.audio = []
          this.phase = m.name === 'session.pause' ? 'paused' : 'ready'
        } else if (m.name === 'media.chunk') {
          if (m.from?.role !== 'bot' || typeof m.value?.content !== 'string')
            return
          const type = m.value.contentType
          if (
            type &&
            (!/^audio\/L16(?:;|$)/i.test(type) ||
              /rate=(?!16000(?:;|$))/.test(type))
          )
            throw new Error('format')
          const bytes = Buffer.from(m.value.content, 'base64')
          if (bytes.length && bytes.length % 2 === 0 && bytes.length <= 64_000)
            this.emit('audio', bytes)
        } else if (m.name === 'speech.transcript') {
          const text = plainText(
            typeof m.value?.text === 'string' ? m.value.text : '',
          )
          if (text.trim())
            this.emit('transcript', {
              id: typeof m.id === 'string' ? m.id.slice(0, 50) : randomUUID(),
              speaker: m.value.origin === 'user' ? 'caller' : 'agent',
              text,
            } satisfies CciTranscript)
        } else if (
          m.name === 'request.update' &&
          m.value?.state === 'detected'
        ) {
          this.emit('interrupt') // The caller spoke over the agent: drop queued playback.
        } else if (m.name === 'call.transfer' || m.name === 'call.end') {
          // The handoff context arrives only in this event; keep it before the socket closes.
          this.finish({
            kind: m.name === 'call.end' ? 'end' : 'transfer',
            context: handoffContext(m.value?.contextVariables),
          })
        } else if (m.name === 'dialog.failed' || m.name === 'error') {
          this.fail(
            m.name === 'dialog.failed'
              ? 'The agent could not continue the conversation.'
              : 'The connector rejected the conversation protocol.',
          )
        }
        // Unknown names and fields are ignored, as the preview protocol requires.
      } catch {
        this.fail('The connector returned an invalid or unsupported message.')
      }
    })
    ws.on('close', (code) => {
      if (this.socket !== ws) return
      clearTimeout(this.timer)
      this.audio = []
      if (this.terminal) return
      if ([400, 401, 403, 404].includes(upgradeStatus))
        return this.fail(
          upgradeStatus === 404
            ? 'The connector could not find this channel (HTTP 404). Check the channel URL.'
            : upgradeStatus === 400
              ? 'The connector rejected the request (HTTP 400).'
              : `The connector did not accept this application (HTTP ${upgradeStatus}). Check the registered application and object ID.`,
        )
      if (code === 1000 || code === 1002)
        return this.fail('The connector closed without a conversation outcome.')
      // Session state survives 15 seconds on the connector; retry within that window.
      this.disconnectedAt ||= performance.now()
      const wait = Math.min(250 * 2 ** this.attempts++, 2000)
      if (performance.now() - this.disconnectedAt + wait >= 14_000)
        return this.fail('The agent connection could not be restored.')
      this.phase = 'reconnecting'
      this.retry = setTimeout(() => void this.connect(), wait)
    })
  }
  /** One frame every 20 ms, silence when the caller is quiet: the stream is the liveness signal. */
  private startPacing() {
    clearTimeout(this.timer)
    // A reconnect has no queued microphone audio; encode its gap in the sample clock.
    this.sampleOffset = Math.max(
      this.sampleOffset,
      Math.floor((performance.now() - this.startedAt) / 20) * 320 - 320,
    )
    const tick = () => {
      if (this.terminal) return
      const elapsed = performance.now() - this.startedAt
      const target = Math.floor(elapsed / 20) * 320 - 320
      if (
        this.phase === 'ready' &&
        this.socket?.readyState === WebSocket.OPEN
      ) {
        if (this.socket.bufferedAmount > 128_000)
          return this.fail('The agent connection is too slow.')
        // Brief database or event-loop delays must not insert holes inside spoken words.
        // Catch up with individual frames, retaining at most 200 ms of stale audio.
        const skip = Math.max(0, (target - this.sampleOffset) / 320 - 10)
        if (skip) {
          this.audio.splice(0, skip)
          this.sampleOffset += skip * 320
        }
        while (this.sampleOffset < target) {
          this.sampleOffset += 320
          this.send(
            'event',
            'media.chunk',
            {
              content: (
                this.audio.shift() || Buffer.alloc(PCM_FRAME_BYTES)
              ).toString('base64'),
            },
            {
              from: { id: this.speakerId, role: 'caller' },
              entities: [
                {
                  streamSequence: this.sequence++,
                  sampleOffset: this.sampleOffset,
                },
              ],
            },
          )
        }
      } else if (this.phase === 'paused') {
        this.sampleOffset = Math.max(this.sampleOffset, target)
      }
      const next = this.startedAt + (Math.floor(elapsed / 20) + 1) * 20
      this.timer = setTimeout(tick, Math.max(1, next - performance.now()))
    }
    const elapsed = performance.now() - this.startedAt
    this.timer = setTimeout(tick, Math.max(1, 20 - (elapsed % 20)))
  }
  pushAudio(bytes: Buffer) {
    if (
      this.terminal ||
      this.phase === 'paused' ||
      this.phase === 'reconnecting'
    )
      return
    if (!bytes.length || bytes.length % PCM_FRAME_BYTES || bytes.length > 6400)
      throw new Error('Expected 16 kHz mono PCM frames.')
    for (let p = 0; p < bytes.length; p += PCM_FRAME_BYTES)
      this.audio.push(Buffer.from(bytes.subarray(p, p + PCM_FRAME_BYTES)))
    if (this.audio.length > 25) this.audio.splice(0, this.audio.length - 25)
  }
  private send(type: string, name: string, value: unknown, extra = {}) {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(
        JSON.stringify({ type, id: randomUUID(), name, value, ...extra }),
      )
  }
  private fail(reason: string) {
    this.finish({ kind: 'failed', reason })
  }
  private finish(outcome?: CciOutcome) {
    if (this.terminal) return
    this.terminal = true
    clearTimeout(this.timer)
    clearTimeout(this.deadline)
    clearTimeout(this.retry)
    this.audio = []
    this.phase = 'closed'
    this.opened?.reject(
      new Error(outcome?.reason || 'The session closed before it opened.'),
    )
    this.opened = undefined
    this.socket?.close()
    if (outcome) this.emit('outcome', outcome)
  }
  /** Caller hung up: tell the connector, then release everything. */
  close() {
    if (this.terminal) return
    this.send('command', 'session.close', { reason: 'normal' })
    this.finish()
    const socket = this.socket
    if (socket && socket.readyState !== WebSocket.CLOSED)
      setTimeout(() => socket.terminate(), 2000)
  }
}
