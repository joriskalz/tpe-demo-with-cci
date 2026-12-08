import { useState } from 'react'
import type { Translate } from './architecture'

function componentGroups(t: Translate) {
  return [
    {
      title: t('Customer tenant', 'Kunden-Tenant'),
      location: t('Microsoft 365 · Teams Phone', 'Microsoft 365 · Teams Phone'),
      nodes: [
        ['Teams Phone', t('The service number terminates on the Teams resource account. TPE associates that account with the operator’s calling application.', 'Die Servicerufnummer führt zum Teams-Ressourcenkonto. TPE verknüpft dieses Konto mit der Telefonie-Anwendung des Betreibers.')],
        ['Microsoft Entra ID', t('Authenticates the desk user. The Teams Phone user has an ACS assignment for the softphone application.', 'Authentifiziert den Benutzer am Agentenplatz. Der Teams-Phone-Benutzer hat eine ACS-Zuweisung für die Softphone-App.')],
        [t('Agent browser', 'Browser des Agenten'), t('Runs the operator’s desk with the ACS Calling SDK. The agent accepts the Teams invitation and reads the handoff summary and intent.', 'Führt den Agentenplatz des Betreibers mit dem ACS Calling SDK aus. Der Agent nimmt die Teams-Einladung an und sieht Zusammenfassung und Anliegen.')],
      ],
    },
    {
      title: t('Contact center operator', 'Contact-Center-Betreiber'),
      location: t('Azure subscription', 'Azure-Abonnement'),
      nodes: [
        ['ACS + Event Grid', t('Event Grid delivers IncomingCall to /api/incoming. ACS answers through Call Automation and sends signed call events to the backend.', 'Event Grid liefert IncomingCall an /api/incoming. ACS nimmt über Call Automation an und sendet signierte Anrufereignisse an das Backend.')],
        ['Azure Container Apps', t('Hosts the desk and the call controller. The controller invites the agent, plays queue and hold audio, and ends the entire call at three minutes.', 'Hostet die Oberfläche und die Anrufsteuerung. Das Backend lädt den Agenten ein, spielt Ansagen und Wartemusik und beendet den gesamten Anruf nach drei Minuten.')],
        [t('Audio bridge', 'Audiobrücke'), t('Connects two WebSockets. It forwards 16 kHz mono PCM from ACS to CCI and feeds the voice agent’s audio back into the call.', 'Verbindet zwei WebSockets. Sie leitet Mono-PCM mit 16 kHz von ACS zu CCI und spielt die Antwort des Sprachagenten in den Anruf zurück.')],
        [t('Demo MCP server', 'Demo-MCP-Server'), t('Runs in the same container at /mcp/service. Its tools look up callers and answer questions about orders, returns, invoices, appointments and outages.', 'Läuft im selben Container unter /mcp/service. Die Tools erkennen Anrufer und beantworten Fragen zu Bestellungen, Retouren, Rechnungen, Terminen und Störungen.')],
        ['Azure Table Storage', t('Stores the demo caller directory and the deadlines for active calls so the server can recover them after a restart.', 'Speichert das Demo-Anruferverzeichnis und die Fristen aktiver Anrufe, damit der Server sie nach einem Neustart wiederherstellen kann.')],
      ],
    },
    {
      title: t('Customer Power Platform environment', 'Power-Platform-Umgebung des Kunden'),
      location: t('CCI · Microsoft-hosted', 'CCI · von Microsoft gehostet'),
      nodes: [
        ['CCI Universal Connector', t('The configured voice channel accepts the bridge’s authenticated WebSocket. It exchanges audio, initial caller context and the transfer or end event.', 'Der konfigurierte Sprachkanal akzeptiert den authentifizierten WebSocket der Brücke. Darüber laufen Audio, der anfängliche Anruferkontext und die Übergabe- oder Endemeldung.')],
        ['TPE Service Desk', t('The published Copilot Studio voice agent greets known callers by name, selects MCP tools and returns a summary and intent when escalating.', 'Der veröffentlichte Copilot-Studio-Sprachagent begrüßt bekannte Kunden mit Namen, wählt MCP-Tools und liefert bei Übergabe Zusammenfassung und Anliegen.')],
      ],
    },
  ]
}
function Components({ t }: { t: Translate }) {
  const groups = componentGroups(t)
  const [selected, select] = useState([0, 0])
  const group = groups[selected[0]]
  const [name, explanation] = group.nodes[selected[1]]
  return <>
    <p className="explorer-note">{t('Hover, focus or tap a component to see its role in this demo.', 'Fahre über einen Baustein, fokussiere ihn oder tippe ihn an, um seine Aufgabe in der Demo zu sehen.')}</p>
    <div className="system-path" aria-label={t('Voice path', 'Sprachpfad')}>
      <strong>{t('Voice path', 'Sprachpfad')}</strong>
      <span>{t('PSTN / browser', 'PSTN / Browser')}</span><b>→</b><span>Teams Phone</span><b>↔</b><span>ACS</span><b>↔</b><span>{t('ISV bridge', 'ISV-Brücke')}</span><b>↔</b><span>CCI</span>
    </div>
    <div className="domain-grid">
      {groups.map((g, i) => <section className={'domain domain-' + i} key={i}>
        <header><h2>{g.title}</h2><p>{g.location}</p></header>
        <div>{g.nodes.map(([label, description], j) => {
          const choose = () => select([i, j])
          return <div key={j}><button type="button" aria-pressed={selected[0] === i && selected[1] === j}
            onPointerEnter={e => { if (e.pointerType === 'mouse') choose() }} onFocus={choose} onClick={choose}
            aria-describedby={'component-description-' + i + '-' + j}>
            {label}<span aria-hidden="true">ⓘ</span>
            <span hidden id={'component-description-' + i + '-' + j}>{description}</span>
          </button>
            {selected[0] === i && selected[1] === j && <p className="mobile-component-detail">{description}</p>}
          </div>
        })}</div>
      </section>)}
    </div>
    <article className={'component-detail domain-' + selected[0]}><span>{group.title}</span><h3>{name}</h3><p>{explanation}</p></article>
  </>
}
function Swimlane({ t }: { t: Translate }) {
  const rows = [
    [t('Dial in', 'Anrufen'), t('Dial the service number or start the browser softphone.', 'Servicerufnummer wählen oder Browsertelefon starten.'), t('Route via the TPE resource account.', 'Über das TPE-Ressourcenkonto zustellen.'), t('Receive IncomingCall, start the 3:00 limit and answer.', 'IncomingCall empfangen, 3:00-Frist starten und annehmen.'), ''],
    [t('Open AI session', 'KI-Sitzung öffnen'), '', '', t('Resolve the ANI or demo number and open both audio streams.', 'ANI oder Demo-Rufnummer zuordnen und beide Audiostreams öffnen.'), t('Receive caller context and greet the caller.', 'Anruferkontext empfangen und Kunden begrüßen.')],
    [t('Self-service', 'Selfservice'), t('Describe the request and hear the reply.', 'Anliegen schildern und Antwort hören.'), '', t('Bridge audio in both directions. MCP returns demo records.', 'Audio in beide Richtungen leiten. MCP liefert Demodaten.'), t('Select the tool and speak the result.', 'Tool wählen und Ergebnis vorlesen.')],
    [t('Resolved', 'Anliegen gelöst'), t('Call ends.', 'Gespräch endet.'), '', t('Close the stream and hang up for everyone.', 'Stream schließen und für alle auflegen.'), t('Signal call.end.', 'call.end senden.')],
    [t('Handoff requested', 'Übergabe gewünscht'), t('Hear the queue announcement in the conversation language.', 'Warteschlangenansage in der Gesprächssprache hören.'), t('Agent’s Teams identity receives the invitation.', 'Die Teams-Identität des Agenten erhält die Einladung.'), t('Stop AI audio, play queue audio and invite a human.', 'KI-Audio stoppen, Warteschlange abspielen und Agenten einladen.'), t('Send call.transfer with summary, intent and reference.', 'call.transfer mit Zusammenfassung, Anliegen und Referenz senden.')],
    [t('Agent answers', 'Agent nimmt an'), t('Continue in the same call.', 'Im selben Gespräch bleiben.'), t('Read the handoff, speak, hold or resume.', 'Übergabe lesen, sprechen, halten oder fortsetzen.'), t('Stop queue audio. On no answer, play the unavailable message and end.', 'Wartemusik stoppen. Bei Nichtannahme die Ansage abspielen und auflegen.'), ''],
    [t('Disconnect', 'Auflegen'), t('Caller can hang up.', 'Kunde kann auflegen.'), t('Agent can hang up.', 'Agent kann auflegen.'), t('End all legs on departure or at the original three-minute deadline, including while on hold.', 'Bei Verlassen oder Ablauf der ursprünglichen Drei-Minuten-Frist alle Verbindungen beenden, auch beim Halten.'), ''],
  ]
  const heads = [t('Call stage', 'Gesprächsphase'), t('Caller', 'Anrufer'), t('Customer · Teams / desk', 'Kunde · Teams / Agentenplatz'), t('Operator · Azure', 'Betreiber · Azure'), 'CCI']
  return <><p className="explorer-note">{t('Read from top to bottom. After self-service, the agent either ends the call or hands it to a person.', 'Von oben nach unten lesen. Nach dem Selfservice beendet der Sprachagent den Anruf oder übergibt ihn an einen Menschen.')}</p>
    <div className="lane-scroll" role="region" aria-label={t('Call flow swimlane', 'Swimlane zum Anrufablauf')} tabIndex={0}>
      <table className="swimlane"><thead><tr>{heads.map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(([stage, ...cells]) => <tr key={stage}><th scope="row">{stage}</th>{cells.map((cell, j) => <td key={j}>{cell && <span>{cell}</span>}</td>)}</tr>)}</tbody>
      </table>
    </div></>
}
function Learn({ t }: { t: Translate }) {
  const prefix = 'https://learn.microsoft.com/' + t('en-us', 'de-de') + '/'
  const articles = [
    ['azure/communication-services/concepts/interop/tpe/teams-phone-extensibility-overview', 'Teams Phone extensibility', t('Teams telephony and the role of the ISV', 'Teams-Telefonie und die Rolle des ISV')],
    ['azure/communication-services/quickstarts/tpe/teams-phone-extensibility-quickstart', t('Provision Teams Phone extensibility', 'Teams Phone Extensibility einrichten'), t('Resource account, calling application and access', 'Ressourcenkonto, Telefonie-App und Berechtigungen')],
    ['azure/communication-services/how-tos/call-automation/audio-streaming-quickstart', 'ACS Call Automation', t('Bidirectional audio streaming', 'Bidirektionales Audiostreaming')],
    ['contact-center-intelligence/administer/integrate-with-universal-connector', 'CCI Universal Connector', t('WebSocket protocol, context and handoff', 'WebSocket-Protokoll, Kontext und Übergabe')],
    ['microsoft-copilot-studio/agents-experience/tools-add-mcp-server-customer-conversation', 'Copilot Studio · MCP', t('Connect tools to a customer conversation agent', 'Tools mit einem Kundenservice-Agenten verbinden')],
  ]
  return <div className="learn-links">{articles.map(([path, title, summary]) => <a href={prefix + path} key={path} target="_blank" rel="noopener noreferrer"><span><strong>{title}</strong><small>{summary}</small></span><span aria-hidden="true">↗</span></a>)}</div>
}
export function ArchitectureDetails({ t }: { t: Translate }) {
  const [tab, select] = useState(0)
  const labels = [t('Components', 'Bausteine'), t('Call flow', 'Anrufablauf'), 'Microsoft Learn']
  return <div className="explorer">
    <div className="explorer-tabs" role="tablist" aria-label={t('Architecture views', 'Architekturansichten')}>
      {labels.map((label, i) => <button role="tab" type="button" id={'view-' + i} tabIndex={i === tab ? 0 : -1} aria-selected={i === tab} key={i}
        onClick={() => select(i)} onKeyDown={e => {
          const next = ({ ArrowLeft: (i + 2) % 3, ArrowRight: (i + 1) % 3, Home: 0, End: 2 } as Record<string, number>)[e.key]
          if (next === undefined) return
          e.preventDefault()
          select(next)
          document.getElementById('view-' + next)?.focus()
        }}>{label}</button>)}
    </div>
    {[Components, Swimlane, Learn].map((View, i) => <section id={'view-panel-' + i} key={i} role="tabpanel" aria-labelledby={'view-' + i} hidden={tab !== i} tabIndex={0}><View t={t}/></section>)}
  </div>
}
