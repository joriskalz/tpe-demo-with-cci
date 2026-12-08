import { ArchitectureDetails } from './architecture-details'
import { CallCountdown } from './call-countdown'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type {
  TeamsCallAgent,
  TeamsCall,
  TeamsIncomingCall,
} from '@azure/communication-calling'
import { Architecture, type Translate } from './architecture'
import { handoffHeader } from '../server/desk-handoff'
import { CallerPhone } from './caller-phone'
import { CustomerEntry } from './customer-entry'
import { ScenarioGuide, ToolbarPanel } from './scenario-guide'
import './style.css'

type Phase =
  'offline' | 'login' | 'ready' | 'ringing' | 'connecting' | 'connected'
const labels: Record<Phase, [string, string]> = {
  offline: ['Signed out', 'Abgemeldet'],
  login: ['Signing in', 'Anmeldung läuft'],
  ready: ['Ready for calls', 'Bereit für Anrufe'],
  ringing: ['Incoming call', 'Eingehender Anruf'],
  connecting: ['Connecting', 'Verbindung wird hergestellt'],
  connected: ['On a call', 'Im Gespräch'],
}
type Context = Record<string, string>
const route = location.pathname.replace(/\/$/, '')
const details = route === '/architektur/details'
const standalone = details || route === '/architektur'
// Fetch the sign-in prerequisites before the click. A cold download of the calling SDK
// can otherwise outlast the browser's transient permission to open an Entra popup.
async function prepareIdentity() {
  const [cfg, { InteractiveBrowserCredential }] = await Promise.all([
    fetch('/api/softphone').then((response) => response.json()),
    import('@azure/identity'),
  ])
  return { cfg, InteractiveBrowserCredential }
}
function AgentDesk() {
  const [lang, setLang] = useState(() =>
    localStorage.getItem('desk-language') === 'de' ? 'de' : 'en',
  )
  const t: Translate = (en, de) => (lang === 'de' ? de : en)
  const [menu, setMenu] = useState<'guide' | 'customers' | 'info' | null>(null)
  const [architecture, setArchitecture] = useState(false)
  const [phase, setPhase] = useState<Phase>('offline')
  const [party, setParty] = useState('')
  const [error, setError] = useState<[string, string] | null>(null)
  const [muted, setMuted] = useState(false)
  const [held, setHeld] = useState(false)
  const [pending, setPending] = useState(false)
  const [context, setContext] = useState<Context | null>(null)
  const [lookup, setLookup] = useState<
    'waiting' | 'missing' | 'auth' | 'failed'
  >('waiting')
  const [lastEnded, setLastEnded] = useState<number | null>(null)
  const handoffId = useRef<string | undefined>(undefined)
  const [deadline, setDeadline] = useState<number | null>(null)
  const agent = useRef<TeamsCallAgent | null>(null)
  const invite = useRef<TeamsIncomingCall | null>(null)
  const active = useRef<TeamsCall | null>(null)
  const busy = useRef(false)
  const loginSetup = useRef<ReturnType<typeof prepareIdentity>>(undefined)
  useEffect(() => {
    if (!standalone) {
      loginSetup.current = prepareIdentity()
      void loginSetup.current.catch(() => {
        loginSetup.current = undefined
      })
    }
  }, [])
  const deskToken = useRef<() => Promise<string>>(undefined)
  useEffect(() => {
    localStorage.setItem('desk-language', lang)
    document.documentElement.lang = lang
    document.title =
      (standalone
        ? details ? t('System architecture', 'Systemarchitektur') : t('Call architecture', 'Anrufarchitektur')
        : t('Agent desk', 'Agentenplatz')) + ' · Teams Phone'
  }, [lang])
  useEffect(
    () => () => {
      void agent.current?.dispose()
    },
    [],
  )
  function ready() {
    setDeadline(null)
    active.current = null
    invite.current = null
    setMuted(false)
    setParty('')
    setHeld(false)
    setPending(false)
    handoffId.current = undefined
    setContext(null)
    setLastEnded(null)
    setPhase('ready')
  }
  const localCaller = useRef({ calling: false, generation: 0 })
  function callerChanged(calling: boolean) {
    localCaller.current = {
      calling,
      generation: localCaller.current.generation + 1,
    }
    if (calling && !invite.current && !active.current) {
      setContext(null)
      setLastEnded(null)
      setLookup('waiting')
    }
  }
  async function requestDesk(action: string, body: object) {
    const token = await deskToken.current?.()
    return fetch('/api/desk/' + action, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  }
  async function desk(call: TeamsCall | TeamsIncomingCall, action: string) {
    const reference = handoffId.current
    const body = reference
      ? { handoffId: reference }
      : { serverCallId: await call.info.getServerCallId() }
    const res = await requestDesk(action, body)
    if (!res.ok) throw Error(String(res.status))
    if (action !== 'end') {
      const data = await res.json()
      if (active.current === call || invite.current === call) {
        setLastEnded(null)
        setContext(data.context)
        setLookup('waiting')
        setHeld(data.held)
        if (typeof data.remainingMs === 'number') setDeadline(Date.now() + data.remainingMs)
      }
    }
  }
  useEffect(() => {
    const call =
      phase === 'ringing'
        ? invite.current
        : phase === 'connected'
          ? active.current
          : null
    if (!call && phase !== 'ready') return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const read = async () => {
      try {
        if (call) {
          await desk(call, 'handoff')
        } else if (!localCaller.current.calling) {
          const generation = localCaller.current.generation
          const res = await requestDesk('last-handoff', {})
          if (!res.ok) throw Error(String(res.status))
          const last = await res.json()
          if (
            !stopped &&
            generation === localCaller.current.generation &&
            !invite.current &&
            !active.current
          ) {
            setContext(last.context)
            setLastEnded(last.endedAt || null)
            setLookup('waiting')
          }
        }
      } catch (e) {
        if (!stopped)
          setLookup(
            e instanceof Error && e.message === '401'
              ? 'auth'
              : e instanceof Error && e.message === '404'
                ? 'missing'
                : 'failed',
          )
      }
      if (!stopped) timer = setTimeout(read, call ? 2500 : 5000)
    }
    void read()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [phase])
  async function signIn() {
    if (busy.current || agent.current) return
    busy.current = true
    setPhase('login')
    setError(null)
    try {
      const { cfg, InteractiveBrowserCredential } = await (loginSetup.current ||
        prepareIdentity())
      if (!cfg.clientId || !cfg.tenantId || !cfg.resourceEndpoint)
        throw Error('config')
      const identity = new InteractiveBrowserCredential({
        tenantId: cfg.tenantId,
        clientId: cfg.clientId,
        redirectUri: location.origin + '/redirect.html',
        loginStyle: 'popup',
      })
      const teamsScope =
        'https://auth.msft.communication.azure.com/TeamsExtension.ManageCalls'
      await identity.getToken(teamsScope)
      deskToken.current = async () =>
        (await identity.getToken(cfg.clientId + '/AgentDesk.Access')).token
      await deskToken.current()
      const [{ AzureCommunicationTokenCredential }, { CallClient }] =
        await Promise.all([
          import('@azure/communication-common'),
          import('@azure/communication-calling'),
        ])
      const credential = new AzureCommunicationTokenCredential({
        tokenCredential: identity,
        resourceEndpoint: cfg.resourceEndpoint,
        scopes: [teamsScope],
      })
      const client = new CallClient()
      if (
        !(
          await (
            await client.getDeviceManager()
          ).askDevicePermission({ audio: true, video: false })
        ).audio
      )
        throw Error('mic')
      const signedIn = await client.createTeamsCallAgent(credential)
      agent.current = signedIn
      signedIn.on('incomingCall', ({ incomingCall }) => {
        if (active.current || invite.current || busy.current) {
          void incomingCall.reject().catch(() => undefined)
          return
        }
        handoffId.current = incomingCall.customContext?.voipHeaders?.find(
          (header) => header.key.toLowerCase() === handoffHeader.toLowerCase(),
        )?.value
        setContext(null)
        setLastEnded(null)
        setLookup('waiting')
        invite.current = incomingCall
        setParty(incomingCall.callerInfo.displayName || '')
        setError(null)
        setPhase('ringing')
        incomingCall.on('callEnded', () => {
          if (invite.current === incomingCall) ready()
        })
      })
      setPhase('ready')
    } catch (e) {
      const detail = e instanceof Error ? e.message : ''
      const code =
        detail.match(
          /AADSTS\d+|popup_window_error|user_cancelled|interaction_in_progress|monitor_popup_timeout/i,
        )?.[0] || (e instanceof Error ? e.name : '')
      const suffix = code ? ' (' + code + ')' : ''
      setError(
        e instanceof Error && e.message === 'mic'
          ? [
              'Allow microphone access to take calls.',
              'Bitte erlaube den Mikrofonzugriff für Anrufe.',
            ]
          : [
              'Could not sign in. Check the Teams account and allow the sign-in window.' +
                suffix,
              'Anmeldung fehlgeschlagen. Bitte Teams-Konto und Anmeldefenster prüfen.' +
                suffix,
            ],
      )
      setPhase('offline')
    } finally {
      busy.current = false
    }
  }
  async function accept() {
    const incoming = invite.current
    if (!incoming || busy.current) return
    busy.current = true
    invite.current = null
    setPhase('connecting')
    try {
      const call = await incoming.accept()
      active.current = call
      const changed = () => {
        if (active.current !== call) return
        if (call.state === 'Connected') setPhase('connected')
        if (call.state === 'Disconnected') ready()
      }
      call.on('stateChanged', changed)
      call.on('isMutedChanged', () => {
        if (active.current === call) setMuted(call.isMuted)
      })
      changed()
    } catch {
      ready()
      setError(['Could not answer the call.', 'Anrufannahme fehlgeschlagen.'])
    } finally {
      busy.current = false
    }
  }
  async function end() {
    const call = active.current
    try {
      if (call) {
        try {
          await desk(call, 'end')
        } catch {
          try {
            await call.hangUp({ forEveryone: true })
          } catch {
            await call.hangUp()
          }
        }
        if (active.current === call) ready()
      } else if (invite.current) {
        const incoming = invite.current
        await incoming.reject()
        if (invite.current === incoming) ready()
      }
    } catch {
      setError(['Could not end the call.', 'Auflegen fehlgeschlagen.'])
    }
  }
  async function control(action: 'hold' | 'mute') {
    const call = active.current
    if (!call || pending) return
    setPending(true)
    setError(null)
    try {
      if (action === 'hold') await desk(call, held ? 'resume' : 'hold')
      else if (call.isMuted) await call.unmute()
      else await call.mute()
    } catch {
      setError([
        'The call control failed. Please try again.',
        'Die Anrufsteuerung ist fehlgeschlagen. Bitte erneut versuchen.',
      ])
    } finally {
      if (active.current === call) setPending(false)
    }
  }
  const title = details ? t('System architecture', 'Systemarchitektur') : t('Call architecture', 'Anrufarchitektur')
  const displayPhase = held
    ? t('Caller on hold', 'Anrufer wartet')
    : t(...labels[phase])
  const summary =
    context?.HandoffSummary || context?.['dialogContext.va_AgentMessage']
  const lookupMessage =
    lookup === 'auth'
      ? t(
          'Desk access expired. Sign in again to load handoff details.',
          'Der Zugriff ist abgelaufen. Melde dich erneut an, um die Übergabe zu laden.',
        )
      : lookup === 'missing'
        ? t(
            'Waiting for the matching call record…',
            'Warten auf den passenden Anrufdatensatz …',
          )
        : lookup === 'failed'
          ? t(
              'Handoff details could not be loaded. Retrying…',
              'Übergabedaten konnten nicht geladen werden. Erneuter Versuch …',
            )
          : phase === 'ringing' ||
              phase === 'connected' ||
              phase === 'connecting'
            ? t(
                'Loading this caller’s handoff…',
                'Übergabe für diesen Anruf wird geladen …',
              )
            : ''
  const fieldNames: Record<string, string> = {
    ConversationLanguage: t('Conversation language', 'Gesprächssprache'),
    language: t('Queue language', 'Sprache der Warteschleife'),
    CustomerName: t('Customer name', 'Kundenname'),
    demoCallerNumber: t('Demo caller number', 'Demo-Rufnummer'),
    ani: t('Caller number (ANI)', 'Rufnummer (ANI)'),
    TransferIntent: t('Intent', 'Anliegen'),
    Reference: t('Reference', 'Referenz'),
    caseId: t('Call reference', 'Anrufreferenz'),
    serviceQueue: t('Service queue', 'Servicewarteschlange'),
    entryPoint: t('Entry point', 'Einstiegspunkt'),
    transferDestination: t('Transfer destination', 'Übergabeziel'),
  }
  return (
    <>
      <header className="top">
        <div className="brand">
          <b className="mark" aria-hidden="true">
            ∿
          </b>
          <strong>Teams Phone</strong>
          <span>Contact Center</span>
        </div>
        <div className="toolbar">
          {standalone ? (
            <a href="/">{t('Agent desk', 'Agentenplatz')}</a>
          ) : (
            <button
              aria-expanded={architecture}
              aria-controls="architecture"
              onClick={() => setArchitecture(!architecture)}
            >
              {architecture
                ? t('Close architecture', 'Architektur schließen')
                : t('Architecture', 'Architektur')}{' '}
              <span aria-hidden="true">{architecture ? '×' : '⇄'}</span>
            </button>
          )}
          <div
            className="language"
            role="group"
            aria-label={t('Language', 'Sprache')}
          >
            {['en', 'de'].map((l) => (
              <button
                key={l}
                lang={l}
                aria-label={l === 'en' ? 'English' : 'Deutsch'}
                aria-pressed={lang === l}
                onClick={() => setLang(l)}
              >
                {l.toUpperCase()}
              </button>
            ))}
          </div>
          {!standalone && (
            <ToolbarPanel
              t={t}
              id="customer-directory"
              titleId="customer-heading"
              label={t('Customers', 'Kunden')}
              title={t('Customer directory', 'Kundenverzeichnis')}
              open={menu === 'customers'}
              setOpen={(open) => setMenu(open ? 'customers' : null)}
            >
              <CustomerEntry
                t={t}
                signedIn={!!agent.current}
                save={(phone, name) =>
                  requestDesk('save-customer', { phone, name })
                }
              />
            </ToolbarPanel>
          )}
          <ToolbarPanel
            t={t}
            id="demo-feedback"
            titleId="feedback-heading"
            label={t('Information and feedback', 'Information und Feedback')}
            icon={
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v6" />
                <circle
                  cx="12"
                  cy="7.6"
                  r="1"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
            }
            title={t('About this demo', 'Über diese Demo')}
            open={menu === 'info'}
            setOpen={(open) => setMenu(open ? 'info' : null)}
          >
            <p>{t(
              'This demo is a proof of concept and is not production-ready.',
              'Diese Demo ist ein Machbarkeitsnachweis und nicht für den produktiven Einsatz geeignet.',
            )}</p>
            <a
              href="https://github.com/joriskalz/tpe-demo-with-cci/blob/main/README.md#production-readiness-gaps-in-the-isv-demo"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('Production readiness gaps (README)', 'Was für den Produktiveinsatz fehlt (README)')} <span aria-hidden="true">↗</span>
            </a>
            {import.meta.env.VITE_FEEDBACK_URL && (
              <>
                <p>{t(
                  'I’d love to hear how the demo worked for you. Send me your feedback or questions.',
                  'Wie hat die Demo für dich funktioniert? Schreib mir dein Feedback oder deine Fragen.',
                )}</p>
                <a href={import.meta.env.VITE_FEEDBACK_URL} target="_blank" rel="noopener noreferrer">
                  {t('Send feedback', 'Feedback senden')} ↗
                </a>
              </>
            )}
          </ToolbarPanel>
          <ToolbarPanel
            t={t}
            id="scenario-guide"
            titleId="scenario-title"
            label={t('Demo scenarios', 'Demo-Szenarien')}
            title={t('Ask the AI agent', 'Fragen an die KI')}
            open={menu === 'guide'}
            setOpen={(open) => setMenu(open ? 'guide' : null)}
          >
            <ScenarioGuide t={t} />
          </ToolbarPanel>
        </div>
      </header>
      <main>
        <h1>{standalone ? title : t('Agent desk', 'Agentenplatz')}</h1>
        <div
          className={
            'workspace' +
            (!standalone ? ' phones' : '') +
            (architecture ? ' split' : '')
          }
        >
          {!standalone && (
            <CallerPhone
              t={t}
              signedIn={!!agent.current}
              request={requestDesk}
              onCallingChange={callerChanged}
              handoffId={
                phase === 'ringing' ||
                phase === 'connecting' ||
                phase === 'connected'
                  ? context?.browserCallId
                  : undefined
              }
            />
          )}
          {!standalone && (
            <section className="panel desk">
              <div className="panelHead">
                <h2>{t('Agent softphone', 'Agententelefon')}</h2>
                <span className={'status ' + phase} role="status">
                  <i />
                  {displayPhase}
                </span>
              </div>
              <div className="dial">
                <div className="handset" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  >
                    <path d="M4 14v-3a8 8 0 0 1 16 0v3M4 12h3v6H5a2 2 0 0 1-2-2v-2a2 2 0 0 1 1-2Zm16 0h-3v6h2a2 2 0 0 0 2-2v-2a2 2 0 0 0-1-2Zm-1 6c0 3-3 3-6 3" />
                  </svg>
                </div>
                <h3>
                  {(!lastEnded && context?.CustomerName) ||
                    party ||
                    (phase === 'offline'
                      ? t('Sign in to take calls', 'Für Anrufe anmelden')
                      : phase === 'ringing' || phase === 'connected'
                        ? t('Phone caller', 'Telefonanrufer')
                        : t('Service line', 'Serviceleitung'))}
                </h3>
                <span className="number">
                  {phase === 'ringing' ||
                  phase === 'connected' ||
                  phase === 'connecting'
                    ? context?.ani || context?.demoCallerNumber || ''
                    : import.meta.env.VITE_SERVICE_NUMBER || t('Teams service line', 'Teams-Serviceleitung')}
                </span>
                {deadline !== null && <CallCountdown until={deadline} t={t} />}
                <div className="actions">
                  {phase === 'offline' && (
                    <button className="primary" onClick={signIn}>
                      {t('Sign in with Teams', 'Mit Teams anmelden')}
                    </button>
                  )}
                  {phase === 'ringing' && (
                    <button className="primary" onClick={accept}>
                      {t('Answer', 'Annehmen')}
                    </button>
                  )}
                  {phase === 'connected' && (
                    <>
                      <button
                        disabled={pending}
                        aria-pressed={muted}
                        onClick={() => control('mute')}
                      >
                        {muted
                          ? t('Unmute', 'Mikrofon einschalten')
                          : t('Mute', 'Stummschalten')}
                      </button>
                      <button
                        disabled={pending}
                        aria-pressed={held}
                        onClick={() => control('hold')}
                      >
                        {held ? t('Resume', 'Fortsetzen') : t('Hold', 'Halten')}
                      </button>
                    </>
                  )}
                  {(phase === 'ringing' || phase === 'connected') && (
                    <button className="end" onClick={end}>
                      {phase === 'ringing'
                        ? t('Decline', 'Ablehnen')
                        : t('End call', 'Auflegen')}
                    </button>
                  )}
                </div>
              </div>
              {error && (
                <p className="error" role="alert">
                  {t(...error)}
                </p>
              )}
              <div className="handoff">
                <div>
                  <small>CCI</small>
                  <h2>
                    {lastEnded
                      ? t(
                          'Last completed handoff',
                          'Letzte abgeschlossene Übergabe',
                        )
                      : t('AI handoff', 'KI-Übergabe')}
                  </h2>
                  {lastEnded && (
                    <time dateTime={new Date(lastEnded).toISOString()}>
                      {new Date(lastEnded).toLocaleTimeString(lang, {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  )}
                </div>
                <button disabled={!context} popoverTarget="call-context">
                  {t('View context', 'Kontext anzeigen')}
                </button>
              </div>
              {context?.CustomerName && (
                <p className="customer-match">
                  <strong>{t('Directory match', 'Verzeichnistreffer')}</strong>{' '}
                  · {context.CustomerName}
                </p>
              )}
              <p className="summary">
                {summary ||
                  lookupMessage ||
                  (context
                    ? t(
                        'No AI summary was supplied for this call.',
                        'Für diesen Anruf liegt keine KI-Zusammenfassung vor.',
                      )
                    : t(
                        'The caller’s summary appears here when CCI hands over.',
                        'Bei der Übergabe durch CCI erscheint hier die Zusammenfassung.',
                      ))}
              </p>
              {context && (
                <div id="call-context" popover="auto">
                  <div className="panelHead">
                    <h2>{t('Handoff context', 'Übergabekontext')}</h2>
                    <button
                      popoverTarget="call-context"
                      popoverTargetAction="hide"
                      aria-label={t('Close', 'Schließen')}
                    >
                      ×
                    </button>
                  </div>
                  <p>{summary}</p>
                  <dl>
                    {Object.entries(context)
                      .filter(
                        ([k]) =>
                          k !== 'HandoffSummary' && k !== 'browserCallId',
                      )
                      .map(([k, v]) => (
                        <div key={k}>
                          <dt>{fieldNames[k] || k}</dt>
                          <dd>{v || '—'}</dd>
                        </div>
                      ))}
                  </dl>
                </div>
              )}
            </section>
          )}
          {(architecture || standalone) && (
            <section className="panel diagram" id="architecture">
              {!standalone && (
                <div className="panelHead">
                  <h2>{title}</h2>
                </div>
              )}
              {details ? <ArchitectureDetails t={t} /> : <>
                <a className="architecture-open" href="/architektur/details/" target="_blank" rel="noopener noreferrer">
                  {t('Explore system architecture', 'Systemarchitektur ansehen')} <span aria-hidden="true">↗</span>
                </a>
                <Architecture t={t} />
              </>}
            </section>
          )}
        </div>
      </main>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<AgentDesk />)
