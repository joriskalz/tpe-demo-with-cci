// Provision the dedicated German voice agent using the environment's existing IVR template.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { parse, stringify } from 'yaml'
function required(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw Error('Missing ' + name)
  return value
}
const org = new URL(required('DATAVERSE_URL')).origin
const environment = required('POWER_PLATFORM_ENVIRONMENT_ID')
const origin = new URL(required('MCP_ORIGIN')).origin
const key = required('MCP_API_KEY')
const templateId = required('CCI_TEMPLATE_BOT_ID')
const prefix = required('DATAVERSE_PUBLISHER_PREFIX')
if (!/^[a-z][a-z0-9]*$/i.test(prefix)) throw Error('Invalid publisher prefix')
const token = (resource: string) =>
  execFileSync(
    'az',
    [
      'account',
      'get-access-token',
      '--resource',
      resource,
      '--query',
      'accessToken',
      '-o',
      'tsv',
    ],
    { encoding: 'utf8' },
  ).trim()
const dataverse = token(org)
const api = `${org}/api/data/v9.2/`

type Row = Record<string, unknown> & { '@odata.etag'?: string }

async function send(
  url: string,
  bearer: string,
  body?: unknown,
  method = 'GET',
): Promise<Row> {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Prefer: 'return=representation',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(
      `${method} ${url.split('?')[0]} failed: ${response.status} ${text.slice(0, 1200)}`,
    )
  }
  return text ? (JSON.parse(text) as Row) : {}
}
const dv = (path: string, body?: unknown, method = 'GET') =>
  send(api + path, dataverse, body, method)
async function find(
  table: string,
  filter: string,
  select: string,
): Promise<Row[]> {
  const query = new URLSearchParams({ $filter: filter, $select: select })
  return ((await dv(`${table}?${query}`)).value as Row[]) ?? []
}

const dump = (value: unknown) => stringify(value, { lineWidth: 0 })
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function components(bot: string): Promise<Row[]> {
  return find(
    'botcomponents',
    `_parentbotid_value eq ${bot}`,
    'botcomponentid,schemaname,name,componenttype,data,description',
  )
}

async function upsert(
  bot: string,
  existing: Row[],
  row: {
    schemaname: string
    name: string
    componenttype: number
    data: string
    description?: string
  },
): Promise<string> {
  const found = existing.find((item) => item.schemaname === row.schemaname)
  if (found) {
    if (found.data === row.data && found.name === row.name && (found.description ?? null) === (row.description ?? null)) return String(found.botcomponentid)
    await dv(
      `botcomponents(${found.botcomponentid})`,
      { name: row.name, data: row.data, description: row.description ?? null },
      'PATCH',
    )
    return found.botcomponentid as string
  }
  const id = randomUUID()
  await dv(
    'botcomponents',
    { botcomponentid: id, ...row, 'parentbotid@odata.bind': `/bots(${bot})` },
    'POST',
  )
  return id
}

async function connectTools(
  bot: string,
  schema: string,
  prefix: string,
  item: { company: string; tools: string },
  existing: Row[],
) {
  // The display name of a connector is limited to 30 characters as well.
  const full = `${item.company} Systems`
  const title = full.length <= 30 ? full : item.company
  const purpose = `Business systems of ${item.company}: the lookups and actions of customer service. For caller recognition use lookup_caller with the session caseId. For business lookups use the demo reference supplied by the caller.`
  const action = existing.find((row) =>
    String(row.schemaname).includes('.action.'),
  )
  // A long company name gives way to the tool set, to stay within the 30 characters.
  const byCompany = `${prefix}_5F${item.company.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-systems`
  const connectorName =
    byCompany.length <= 30 ? byCompany : `${prefix}_5F${item.tools}-systems`
  const select = 'connectorid,connectorinternalid,name,openapidefinition'
  let [connector] = await find(
    'connectors',
    `name eq '${connectorName}'`,
    select,
  )
  if (!connector) {
    await dv(
      'connectors',
      {
        name: connectorName,
        displayname: title,
        description: purpose,
        connectortype: 1,
        openapidefinition: JSON.stringify({
          swagger: '2.0',
          info: { title, description: purpose, version: '1.0.0' },
          host: new URL(origin).host,
          basePath: '/',
          schemes: ['https'],
          paths: {
            [`/mcp/${item.tools}`]: {
              post: {
                summary: title,
                description: purpose,
                operationId: 'InvokeServer',
                'x-ms-agentic-protocol': 'mcp-streamable-1.0',
                responses: { '200': { description: 'Immediate Response' } },
              },
            },
          },
          securityDefinitions: {
            api_key: { type: 'apiKey', in: 'header', name: 'x-mcp-api-key' },
          },
          security: [{ api_key: [] }],
        }),
        connectionparameters: JSON.stringify({
          api_key: {
            type: 'securestring',
            uiDefinition: {
              displayName: 'x-mcp-api-key',
              description: `The API key of the ${item.company} systems`,
              constraints: { required: 'true', clearText: false },
            },
          },
        }),
      },
      'POST',
    )
    for (
      let attempt = 0;
      attempt < 10 && !connector?.connectorinternalid;
      attempt++
    ) {
      await sleep(3000)
      ;[connector] = await find(
        'connectors',
        `name eq '${connectorName}'`,
        select,
      )
    }
    console.log('  created connector', connectorName)
  }
  const connectorApi = connector?.connectorinternalid
  if (!connectorApi)
    throw new Error(`The connector ${connectorName} has no API id yet.`)

  if (connector?.openapidefinition) {
    const definition = JSON.parse(String(connector.openapidefinition))
    if (definition.host !== new URL(origin).host) {
      definition.host = new URL(origin).host
      await dv(
        `connectors(${connector.connectorid})`,
        { openapidefinition: JSON.stringify(definition) },
        'PATCH',
      )
    }
  }
  if (action) {
    const data = parse(action.data as string) as Record<string, unknown>
    data.modelDisplayName = title
    data.modelDescription = purpose
    await dv(
      `botcomponents(${action.botcomponentid})`,
      { name: title, data: dump(data) },
      'PATCH',
    )
    return
  }
  const referenceName = `${schema}.cr.BusinessSystems`
  const [reference] = await find(
    'connectionreferences',
    `connectionreferencelogicalname eq '${referenceName}'`,
    'connectionreferenceid,connectionid',
  )
  const connection =
    (reference?.connectionid as string) ?? randomUUID().replaceAll('-', '')
  await send(
    `https://api.powerapps.com/providers/Microsoft.PowerApps/apis/${connectorApi}/connections/${connection}?api-version=2016-11-01`,
    token('https://service.powerapps.com/'),
    {
      properties: {
        displayName: title,
        environment: {
          id: `/providers/Microsoft.PowerApps/environments/${environment}`,
          name: environment,
        },
        connectionParameters: { api_key: key },
      },
    },
    'PUT',
  )
  const referenceId =
    (reference?.connectionreferenceid as string) ?? randomUUID()
  if (!reference) {
    await dv(
      'connectionreferences',
      {
        connectionreferenceid: referenceId,
        connectionreferencelogicalname: referenceName,
        connectionreferencedisplayname: title,
        connectorid: `/providers/Microsoft.PowerApps/apis/${connectorApi}`,
        connectionid: connection,
        promptingbehavior: 0,
      },
      'POST',
    )
  }
  const actionId = await upsert(bot, existing, {
    schemaname: `${schema}.action.BusinessSystems`,
    name: title,
    componenttype: 9,
    data: dump({
      kind: 'TaskDialog',
      modelDisplayName: title,
      modelDescription: purpose,
      action: {
        kind: 'InvokeExternalAgentTaskAction',
        connectionReference: referenceName,
        connectionProperties: { mode: 'Maker' },
        operationDetails: {
          kind: 'ModelContextProtocolMetadata',
          operationId: 'InvokeServer',
          tools: { kind: 'UseAllTools' },
        },
      },
    }),
  })
  await dv(
    `botcomponents(${actionId})/botcomponent_connectionreference/$ref`,
    { '@odata.id': `${api}connectionreferences(${referenceId})` },
    'POST',
  )
  console.log('  connected tools', `/mcp/${item.tools}`)
}

const schema = prefix + '_tpeServiceDesk'
const name = 'TPE Service Desk'
const template = await dv(`bots(${templateId})`)
let [bot] = await find('bots', `schemaname eq '${schema}'`, 'botid')
if (!bot) {
  const config = JSON.parse(String(template.configuration))
  config.gPTSettings.defaultSchemaName = schema + '.gpt.default'
  bot = await dv(
    'bots',
    {
      botid: randomUUID(),
      name,
      schemaname: schema,
      language: 1031,
      configuration: JSON.stringify(config),
      ...Object.fromEntries(
        [
          'template',
          'authenticationmode',
          'authenticationtrigger',
          'runtimeprovider',
        ].map((k) => [k, template[k]]),
      ),
    },
    'POST',
  )
}
const id = String(bot.botid)
const existing = await components(id)
const parts = await components(String(template.botid))
const put = (
  suffix: string,
  title: string,
  type: number,
  data: unknown,
  description?: string,
) =>
  upsert(id, existing, {
    schemaname: schema + suffix,
    name: title,
    componenttype: type,
    data: dump(data),
    description,
  })
for (const part of parts) {
  const suffix = String(part.schemaname).slice(
    String(template.schemaname).length,
  )
  if (!(
    (suffix.startsWith('.topic.') && !suffix.includes('.behavior.')) ||
    suffix === '.settings.Ivr'
  ))
    continue
  const data = parse(String(part.data))
  if (suffix === '.topic.ConversationStart') {
    const welcome = (id: string, message: string) => ({
      kind: 'SendActivity', id, activity: { text: [message], speak: [message] },
    })
    const english = 'StartsWith(Lower(Global.language), "en")'
    const known = '!IsBlank(Trim(Global.CustomerName))'
    data.beginDialog.actions = [{
      kind: 'ConditionGroup', id: 'welcomeLanguage',
      conditions: [
        { id: 'knownEnglish', condition: `=And(${english}, ${known})`,
          actions: [welcome('greetKnownEnglish', 'Hello {Global.CustomerName}, welcome to the TPE Service Desk. How can I help you today?')] },
        { id: 'knownGerman', condition: '=' + known,
          actions: [welcome('greetKnownGerman', 'Hallo {Global.CustomerName}, willkommen beim TPE Service Desk. Wie kann ich Ihnen helfen?')] },
        { id: 'englishWelcome', condition: '=' + english,
          actions: [welcome('greetEnglish', 'Welcome to the TPE Service Desk. How can I help you today?')] },
      ],
      elseActions: [welcome('greet', 'Willkommen beim TPE Service Desk. Ich helfe bei Bestellungen, Retouren, Rechnungen, Terminen und Störungen. Wie kann ich Ihnen helfen?')],
    }]
  }
  await put(suffix, String(part.name), Number(part.componenttype), data)
}
const skills = [
  [
    'caller',
    'Caller recognition',
    'On the first customer turn when session ani or demoCallerNumber is present, invoke lookup_caller with the exact caseId from session context, including when the caller asks for a person immediately. Do not ask the caller for a case ID or number. If a name is first found after the opening greeting, address the caller by that name naturally on your next reply. Respect any correction or preferred name from the caller. An ANI match is not authentication. If the number is withheld, unknown, disputed, or lookup fails, continue with a neutral greeting.',
  ],
  [
    'orders',
    'Orders and delivery',
    'For shipment or delivery questions ask for the order reference and use get_order_status. Give the status and next step.',
  ],
  [
    'returns',
    'Returns',
    'For returns ask for the order reference and use check_return. Explain eligibility and the next step. Do not promise a refund.',
  ],
  [
    'billing',
    'Invoices',
    'For an amount or invoice question ask for the invoice reference and use get_invoice. Read the amount and payment status.',
  ],
  [
    'appointments',
    'Appointments',
    'For booking enquiries ask for the appointment reference and use get_appointment. Escalate a request to change the booking.',
  ],
  [
    'service',
    'Service incidents',
    'For an outage ask for the service area reference and use get_service_status. Give the incident and next update.',
  ],
]
const instructions =
  'You answer German telephone calls for TPE Service Desk. Speak briefly in German by default. Respond in English when the caller speaks English or selects English. The opening context can contain CustomerName from the directory. Use it as a possible match, and use lookup_caller with the session caseId for recognition. Use the relevant skill and its business tool for all factual lookups. Order, invoice, appointment and outage records are synthetic. At the first caller turn use the Caller recognition skill if ani or demoCallerNumber is available. For lookup_caller the caseId comes only from session context. Ask for a reference before a business scenario lookup. Demo examples on request: order 1042, invoice 7102, appointment 3301, service area 10115. Every lookup requires an actual MCP invocation. Report only values explicitly returned by the tool. If the tool is unavailable or returns no matching record, say that you cannot verify the answer. Never invent a dispatch date, amount, booking or delivery status. If a caller asks for a person or a request needs an exception, use Escalate to human agent. Supply ConversationLanguage, TransferIntent, Reference and a factual HandoffSummary in the caller’s language covering the request, lookup results and what remains. End the conversation when the caller is finished.'
await put(
  '.gpt.default',
  name,
  15,
  {
    kind: 'GptComponentMetadata',
    description: 'Customer service voice agent',
    instructions,
    channelInstructions: [{ channel: 'Voice', instructions }],
  },
  'Service desk for orders, returns, billing, appointments and outages.',
)
for (const [key, title, content] of skills)
  await put(
    '.skill.' + key,
    title,
    9,
    { kind: 'InlineAgentSkill', content },
    content,
  )
const inputs = ['entryPoint', 'caseId', 'serviceQueue', 'ani', 'demoCallerNumber', 'CustomerName', 'language']
const outputs = [
  'TransferIntent',
  'HandoffSummary',
  'Reference',
  'ConversationLanguage',
  'transferDestination',
]
for (const field of [...inputs, ...outputs])
  await put('.GlobalVariableComponent.' + field, field, 12, {
    kind: 'Variable',
    name: field,
    scope: 'Conversation',
    isExternalInitializationAllowed: inputs.includes(field),
    isOutputToExternalCallers: outputs.includes(field),
    aIVisibility: 'UseInAIContext',
    defaultValue: '=Text("")',
  })
const descriptions = [
  'Issue category: order, return, billing, appointment, service or general.',
  'Factual AI summary in the caller’s language, up to 240 characters. Include what the caller needs, steps taken and next action.',
  'Reference used in this conversation, if any.',
  'Return en-GB for an English conversation or de-DE for a German conversation. Use the language the caller is speaking.',
]
const fields = outputs.filter(field => field !== 'transferDestination')
const input = fields.map((propertyName, i) => ({
  kind: 'AutomaticTaskInput',
  propertyName,
  description: descriptions[i],
  entity: 'StringPrebuiltEntity',
  shouldPromptUser: false,
}))
await put(
  '.topic.behavior.escalate.Escalatetohumanagent',
  'Escalate to human agent',
  9,
  {
    kind: 'AdaptiveDialog',
    modelDisplayName: 'Escalate to human agent',
    modelDescription:
      'Transfer the caller to the service desk. Provide TransferIntent, HandoffSummary and any Reference.',
    inputs: input,
    beginDialog: {
      kind: 'OnEscalate',
      id: 'main',
      intent: {},
      actions: [
        ...outputs.map((field) => ({
          kind: 'SetVariable',
          id: 'set' + field,
          variable: 'Global.' + field,
          value:
            field === 'transferDestination'
              ? '="service-desk"'
              : '=Left(Topic.' + field + ', 256)',
        })),
        {
          kind: 'ConditionGroup', id: 'handoffLanguage',
          conditions: [{ id:'englishHandoff', condition:'=StartsWith(Lower(Global.ConversationLanguage), "en")',
            actions:[{kind:'SendActivity', id:'announceEnglish', activity:'I’ll connect you to our service team.'}] }],
          elseActions: [{kind:'SendActivity', id:'announce', activity:'Ich verbinde Sie mit unserem Service-Team.'}],
        },
        {
          kind: 'TransferConversationV2',
          id: 'transfer',
          transferType: {
            kind: 'TransferToAgent',
            messageToAgent: '{Global.HandoffSummary}',
            context: { kind: 'AutomaticTransferContext' },
          },
        },
      ],
    },
    inputType: {
      properties: Object.fromEntries(
        fields.map((field, i) => [
          field,
          { displayName: field, description: descriptions[i], type: 'String' },
        ]),
      ),
    },
  },
)
await connectTools(
  id,
  schema,
  prefix,
  { company: 'TPE Demo', tools: 'service' },
  await components(id),
)
await dv(`bots(${id})/Microsoft.Dynamics.CRM.PvaPublish`, {}, 'POST')
console.log('Requested publication of', name, id)
