import type { ReactNode } from 'react'
import './architecture.css'
export type Translate = (english: string, german: string) => string
export function Architecture({ t }: { t: Translate }) {
  const node = (label: string, title: string, detail: string) => (
    <div className="node">
      <small>{label}</small>
      <strong>{title}</strong>
      <span>{detail}</span>
    </div>
  )
  const arrow = (both = false) => (
    <span className="arrow" aria-hidden="true">
      {both ? '↔' : '→'}
    </span>
  )
  const lane = (title: string, path: ReactNode, style: string) => (
    <section className={'lane ' + style}>
      <h3>{title}</h3>
      <div className="route">{path}</div>
    </section>
  )
  return (
    <div className="map">
      {lane(
        t('Incoming call', 'Anrufannahme'),
        <>
          {node('PSTN', t('Caller', 'Anrufer'), import.meta.env.VITE_SERVICE_NUMBER || t('Service number', 'Servicerufnummer'))}
          {arrow()}
          {node(
            'Microsoft',
            'Teams Phone',
            t('Teams resource account', 'Teams-Ressourcenkonto'),
          )}
          {arrow()}
          {node(
            'TPE / ACS',
            'Event Grid',
            t('IncomingCall event', 'IncomingCall-Ereignis'),
          )}
          {arrow()}
          {node(
            'ISV',
            'Call Automation',
            t('Answer and start streaming', 'Annehmen und Stream starten'),
          )}
        </>,
        'control',
      )}
      {lane(
        t('Voice and customer service', 'Sprache und Kundenservice'),
        <>
          {node('ACS', t('Call audio', 'Anrufaudio'), 'PCM · 16 kHz')}
          {arrow(true)}
          {node(
            'ISV',
            t('Audio bridge', 'Audiobrücke'),
            t('Two WebSockets', 'Zwei WebSockets'),
          )}
          {arrow(true)}
          {node(
            'Universal Connector',
            'TPE Service Desk',
            t('CCI voice agent', 'CCI-Sprachagent'),
          )}
          {arrow(true)}
          {node(
            'ISV · MCP',
            t('Demo tools', 'Demo-Tools'),
            t('Caller lookup and five service scenarios', 'Anrufererkennung und fünf Serviceszenarien'),
          )}
        </>,
        'media',
      )}
      <section className="lane outcome">
        <h3>{t('How the call ends', 'So endet der Anruf')}</h3>
        <div className="branches">
          <article>
            <code>call.transfer</code>
            <strong>{t('Human handoff', 'Übergabe an einen Menschen')}</strong>
            <p>
              {t(
                'CCI sends the AI summary, intent and reference. The ISV stops streaming, plays queue audio and invites the Teams agent into the same call.',
                'CCI sendet KI-Zusammenfassung, Anliegen und Referenz. Das ISV-Backend stoppt den Stream, spielt Wartemusik und lädt den Teams-Agenten in dasselbe Gespräch ein.',
              )}
            </p>
          </article>
          <article>
            <code>call.end</code>
            <strong>
              {t('Self-service complete', 'Selfservice abgeschlossen')}
            </strong>
            <p>
              {t(
                'CCI signals completion. ACS ends the call for everyone. After handoff, either the caller or the human agent can end the call.',
                'CCI meldet den Abschluss. ACS beendet den Anruf für alle. Nach der Übergabe können sowohl Anrufer als auch Agent das Gespräch beenden.',
              )}
            </p>
          </article>
        </div>
      </section>
      <details>
        <summary>
          {t(
            'Endpoints, identity and regions',
            'Endpunkte, Identität und Regionen',
          )}
        </summary>
        <p>
          {t(
            'Event Grid delivers /api/incoming. ACS sends signed events to /api/callback/:id and audio to /api/media/:id. The bridge authenticates to CCI through its federated managed identity. CCI receives the caller number (ANI). Its MCP tool uses the call reference to match the customer in Azure Table Storage. The human agent signs in with Entra.',
            'Event Grid liefert an /api/incoming. ACS sendet signierte Ereignisse an /api/callback/:id und Audio an /api/media/:id. Die Brücke authentifiziert sich über ihre föderierte verwaltete Identität bei CCI. CCI erhält die Rufnummer (ANI). Das MCP-Tool ermittelt über die Anrufreferenz den Kundeneintrag in Azure Table Storage. Der Agent meldet sich über Entra an.',
          )}
        </p>
        <p>
          {t(
            'The operator chooses the Azure region and ACS data location. Teams and CCI use the service locations assigned to the customer’s environments.',
            'Der Betreiber wählt Azure-Region und ACS-Datenstandort. Teams und CCI verwenden die Dienststandorte der Kundenumgebungen.',
          )}
        </p>
      </details>
    </div>
  )
}
