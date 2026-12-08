import { CallCountdown } from './call-countdown'
import { useEffect, useRef, useState } from 'react'
import type { Call, CallAgent, CallClient } from '@azure/communication-calling'
import type { Translate } from './architecture'

type CallerSession = {
  id?: string
  agent?: CallAgent
  client?: CallClient
  call?: Call
  handoffMuted?: boolean
  cancelled?: boolean
}
type CallerPhase = 'idle' | 'starting' | 'ringing' | 'connected' | 'ending'

export function CallerPhone({
  t,
  signedIn,
  handoffId,
  onCallingChange,
  request,
}: {
  t: Translate
  signedIn: boolean
  handoffId?: string
  onCallingChange: (calling: boolean) => void
  request: (action: string, body: object) => Promise<Response>
}) {
  const [deadline, setDeadline] = useState<number | null>(null)
  const [phase, setPhase] = useState<CallerPhase>('idle')
  const [phone, setPhone] = useState('')
  const [muted, setMuted] = useState(false)
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState<
    'number' | 'mic' | 'start' | 'ended' | 'control' | null
  >(null)
  const current = useRef<CallerSession | null>(null)
  const alive = useRef(true)
  const phaseLabel = {
    idle: t('Ready to dial', 'Anrufbereit'),
    starting: t('Connecting', 'Verbindung wird hergestellt'),
    ringing: t('Ringing', 'Klingelt'),
    connected: t('Connected', 'Verbunden'),
    ending: t('Ending call', 'Anruf wird beendet'),
  }[phase]
  async function release(session: CallerSession) {
    await session.agent?.dispose().catch(() => undefined)
    await session.client?.dispose().catch(() => undefined)
    if (session.id)
      await request('release-caller', { id: session.id }).catch(() => undefined)
  }
  function finished(session: CallerSession) {
    if (current.current !== session) return
    current.current = null
    if (alive.current) {
      onCallingChange(false)
      setDeadline(null)
      setPhase('idle')
      setMuted(false)
      setChanging(false)
    }
    void release(session)
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      const s = current.current
      if (s) s.cancelled = true
      if (s?.call)
        void s.call
          .hangUp()
          .catch(() => undefined)
          .finally(() => finished(s))
    }
  }, [])
  useEffect(() => {
    const s = current.current
    if (!s?.call || !handoffId || handoffId !== s.id || s.handoffMuted) return
    s.handoffMuted = true
    void s.call
      .mute()
      .then(() => {
        if (current.current === s) setMuted(true)
      })
      .catch(() => {
        if (current.current === s) setError('control')
      })
  }, [handoffId, phase])
  useEffect(() => {
    if (phase !== 'connected' && phase !== 'ringing' && phase !== 'starting') return
    const session = current.current
    if (!session) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function sync() {
      if (session?.id) {
        try {
          const response = await request('caller-deadline', { id: session.id })
          const data = response.ok && await response.json()
          if (typeof data?.remainingMs === 'number') {
            if (!stopped && current.current === session) setDeadline(Date.now() + data.remainingMs)
            return
          }
        } catch { /* Retry while the incoming call is being registered. */ }
      }
      if (!stopped) timer = setTimeout(sync, 1000)
    }
    void sync()
    return () => { stopped = true; clearTimeout(timer) }
  }, [phase])
  async function dial() {
    if (current.current) return
    const s: CallerSession = {}
    current.current = s
    onCallingChange(true)
    setPhase('starting')
    setError(null)
    setMuted(false)
    try {
      const [{ CallClient }, { AzureCommunicationTokenCredential }] =
        await Promise.all([
          import('@azure/communication-calling'),
          import('@azure/communication-common'),
        ])
      if (!alive.current || s.cancelled) {
        finished(s)
        return
      }
      const response = await request('caller-token', {
        demoNumber: phone.trim(),
        language: t('en-GB', 'de-DE'),
      })
      if (!response.ok)
        throw Error(response.status === 400 ? 'number' : 'start')
      const config = await response.json()
      s.id = config.id
      if (s.cancelled) {
        finished(s)
        return
      }
      s.client = new CallClient()
      if (
        !(
          await (
            await s.client.getDeviceManager()
          ).askDevicePermission({ audio: true, video: false })
        ).audio
      )
        throw Error('mic')
      s.agent = await s.client.createCallAgent(
        new AzureCommunicationTokenCredential(config.token),
        { displayName: 'Browser caller' },
      )
      if (!alive.current || s.cancelled) {
        finished(s)
        return
      }
      const call = s.agent.startCall([{ teamsAppId: config.teamsAppId }], {
        audioOptions: { muted: false },
      })
      s.call = call
      const changed = () => {
        if (current.current !== s) return
        if (call.state === 'Connected') {
          setMuted(call.isMuted)
          setPhase('connected')
        } else if (call.state === 'Ringing') setPhase('ringing')
        else if (call.state === 'Disconnected') {
          if (call.callEndReason?.code) setError('ended')
          finished(s)
        }
      }
      call.on('stateChanged', changed)
      call.on('isMutedChanged', () => {
        if (current.current === s) setMuted(call.isMuted)
      })
      changed()
    } catch (e) {
      if (alive.current)
        setError(
          e instanceof Error && e.message === 'mic'
            ? 'mic'
            : e instanceof Error && e.message === 'number'
              ? 'number'
              : 'start',
        )
      finished(s)
    }
  }
  async function end() {
    const s = current.current
    if (!s) return
    s.cancelled = true
    setPhase('ending')
    if (!s.call) return
    try {
      await s.call.hangUp()
      finished(s)
    } catch {
      if (current.current === s) {
        setPhase(s.call.state === 'Connected' ? 'connected' : 'ringing')
        setError('control')
      }
    }
  }
  async function toggleMic() {
    const s = current.current
    if (!s?.call || changing) return
    setChanging(true)
    try {
      if (s.call.isMuted) await s.call.unmute()
      else await s.call.mute()
      if (current.current === s) setMuted(s.call.isMuted)
    } catch {
      if (current.current === s) setError('control')
    } finally {
      if (current.current === s) setChanging(false)
    }
  }
  return (
    <section className="panel customer-phone" aria-labelledby="caller-heading">
      <div className="panelHead">
        <h2 id="caller-heading">{t('Customer softphone', 'Kundentelefon')}</h2>
        <span role="status" className={'status ' + phase}>
          <i />
          {phaseLabel}
        </span>
      </div>
      <div className="dial customer-dial">
        <h3>{t('Call the service desk', 'Service-Desk anrufen')}</h3>
        <p className="number">Teams Phone · TPE Service Desk</p>
        {deadline !== null && <CallCountdown until={deadline} t={t} />}
        <label htmlFor="browser-number">
          {t('Demo caller number (optional)', 'Demo-Rufnummer (optional)')}
        </label>
        <input
          type="tel"
          id="browser-number"
          disabled={phase !== 'idle'}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          maxLength={48}
          aria-describedby="browser-number-hint"
        />
        <small id="browser-number-hint">
          {t(
            'Use a saved international number for customer lookup.',
            'Für die Kundenerkennung eine gespeicherte internationale Rufnummer verwenden.',
          )}
        </small>
        {phase === 'connected' && (
          <p className="mic-status" role="status">
            {muted
              ? t('Customer microphone muted', 'Kundenmikrofon stumm')
              : t('Customer microphone on', 'Kundenmikrofon an')}
          </p>
        )}
        <div className="actions">
          {phase === 'idle' ? (
            <button className="primary" disabled={!signedIn} onClick={dial}>
              {t('Start customer call', 'Kundenanruf starten')}
            </button>
          ) : (
            <>
              {phase === 'connected' && (
                <button disabled={changing} onClick={toggleMic}>
                  {muted
                    ? t('Unmute customer', 'Kundenmikrofon einschalten')
                    : t('Mute customer', 'Kundenmikrofon stummschalten')}
                </button>
              )}
              <button
                className="end"
                disabled={phase === 'ending'}
                onClick={end}
              >
                {t('End customer call', 'Kundenanruf beenden')}
              </button>
            </>
          )}
        </div>
      </div>
      {!signedIn && (
        <p className="summary">
          {t(
            'Sign in at the agent desk to use the browser caller.',
            'Am Agentenplatz anmelden, um das Kundentelefon zu verwenden.',
          )}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error === 'number'
            ? t(
                'Use an international number with its country code.',
                'Internationale Rufnummer mit Ländervorwahl eingeben.',
              )
            : error === 'mic'
              ? t(
                  'Allow microphone access in the browser to start the call.',
                  'Mikrofonzugriff im Browser erlauben, um anzurufen.',
                )
              : error === 'ended'
                ? t(
                    'The customer call disconnected.',
                    'Die Verbindung des Kundentelefons wurde getrennt.',
                  )
                : error === 'control'
                  ? t(
                      'The caller control failed. Please try again.',
                      'Die Anrufsteuerung ist fehlgeschlagen. Bitte erneut versuchen.',
                    )
                  : t(
                      'Could not start the customer call. Please try again.',
                      'Der Kundenanruf konnte nicht gestartet werden. Bitte erneut versuchen.',
                    )}
        </p>
      )}
    </section>
  )
}
