# Teams Phone contact center with Contact Center Intelligence

> [!IMPORTANT]
> **This is a proof of concept. It is not production-ready.** Use it to understand how a call moves between Teams Phone, ACS, CCI and a human agent. For a real deployment, verify supported capabilities, identity requirements, licensing and regional availability against the current Microsoft Learn guidance for your integration path. [Teams Phone extensibility and its capability matrix](https://learn.microsoft.com/en-us/azure/communication-services/concepts/interop/tpe/teams-phone-extensibility-capabilities) · [CCI Universal Connector protocol and onboarding](https://learn.microsoft.com/en-us/contact-center-intelligence/administer/integrate-with-universal-connector) · [Native Teams Phone integration for voice agents](https://learn.microsoft.com/en-us/microsoftteams/aa-cq-direct-mcs)

This demo shows how an independent software vendor can answer a Teams Phone service number, let a Microsoft Contact Center Intelligence (CCI) voice agent help the caller, and bring a human Teams agent into the same call. The browser desk includes a customer softphone, a human agent softphone, and English and German views of the call architecture.

## Run locally

Use Node.js 22 and npm. From the repository root, run:

```sh
npm ci
npm test
npm run build
npm start
```

Open [the desk](http://localhost:8080/) or [the architecture explorer](http://localhost:8080/architektur/details/). You can explore the interface without cloud credentials. Signing in, placing calls, looking up callers and running the voice probe require the cloud setup below. The server exposes a process health check at `/api/health`. Set `PORT` to change the listening port.

## Architecture

```mermaid
flowchart LR
  caller[Phone or customer softphone] --> teams[Teams Phone resource account]
  teams -->|TPE| acs[Azure Communication Services]
  acs -->|IncomingCall via Event Grid| app[ISV backend]
  app -->|Answer, hold, invite, hang up| acs
  acs <-->|PCM over WebSocket| app
  app <-->|Universal Connector| ai[CCI voice agent]
  ai -->|Tool calls| mcp[Demo MCP server]
  mcp --> directory[Caller directory]
  app --> directory
  acs <-->|Teams invitation and audio| human[Browser agent]
  human -->|Handoff context and controls| app
```

| Responsibility | Components and behavior |
| --- | --- |
| Customer’s Microsoft 365 tenant | Teams Phone owns the service number and resource account. Its bot application ID identifies the ISV calling application, and its ACS assignment routes the call. A voice-enabled Teams user signs into the ISV desk with Entra. |
| ISV’s Azure subscription | Event Grid delivers the incoming call. A Node.js service on Azure Container Apps answers through ACS Call Automation, bridges bidirectional 16 kHz mono PCM, plays queue and hold audio, and invites the configured human agent. The same service hosts the React desk and the MCP tools. Azure Table Storage holds the caller directory and call deadlines. |
| Customer’s Power Platform environment | The published Customer Assist Agent receives voice and initial context through its CCI Universal Connector channel. Its skills use MCP tools for caller recognition, orders, returns, invoices, appointments and service outages. |

On escalation, CCI sends `call.transfer` with the summary, intent and available reference. The backend closes the AI media stream, plays the waiting announcement in the conversation language, and invites the human. The signed-in desk retrieves the context for that specific call. On self-service completion, participant departure, or expiry of the **three-minute limit**, the backend ends the call for all participants. Queueing and time on hold count toward the same limit. The current demo routes to one configured Teams user and runs a single backend replica.

## Native Teams Phone + CCI with Teams call queues

An organization that uses Teams Phone as its contact center can connect a service number directly to a Customer Assist Agent. Teams Phone handles the call, the agent handles the conversation, and a Teams call queue distributes an escalated call to a representative. Microsoft hosts this voice integration. The ACS bridge and browser desk described above belong to the separate ISV demo. [Voice-enable a Copilot Studio agent in Teams Phone](https://learn.microsoft.com/en-us/microsoftteams/aa-cq-direct-mcs)

1. **Define the destinations in Teams.** In Teams admin center, create a tag template and map each tag to a Teams call queue. For example, map `Billing-DE` to German Billing and `Billing-EN` to English Billing. The Teams administrator owns this mapping and can change a queue destination while keeping the tag used by the agent. [Teams tag templates](https://learn.microsoft.com/en-us/microsoftteams/aa-cq-plan-templates-resources#tags)
2. **Connect the number to the agent.** Publish the Customer Assist Agent to the Teams Phone channel. In Teams admin center, create and license an **AI Agent** resource account, assign its service number, and select the published agent and the tag template on that account. Teams makes the template’s transfer destinations available to the agent for incoming calls. [AI Agent resource account setup](https://learn.microsoft.com/en-us/microsoftteams/aa-cq-direct-mcs#teams-admin-center-setup-and-configuration)
3. **Choose the tag in Copilot Studio.** On the agent’s **Build** tab, add **Tools → System tools → Escalate**, choose **Teams Phone**, and select **Teams call queue via Tags**. Configure the escalation topic to use the caller’s intent and conversation language to choose among the configured tags. Define a general-service tag for requests that match none of your specialist rules. Publish the updated agent. [Configure Teams Phone escalation and tags](https://learn.microsoft.com/en-us/microsoft-copilot-studio/agents-experience/voice-teams-phone-agent-customer-conversation#configure-teams-phone-escalation-and-tags)

For example, a caller says, *“Meine Rechnung wurde doppelt abgebucht. Kann ich mit jemandem sprechen?”* The agent recognizes a billing dispute, a request for a human, and German as the conversation language. Its escalation topic selects `Billing-DE` and invokes the Teams Phone transfer. Teams uses the destination configured for that tag and connects the call to **German Billing**. Intent and language are inputs to the agent’s decision. The selected tag identifies the transfer destination. To verify both branches, repeat the call in English and confirm that **English Billing** rings. [Customer Assist Agent transfer behavior](https://learn.microsoft.com/en-us/microsoft-copilot-studio/agents-experience/voice-teams-phone-agent-customer-conversation#configure-teams-phone-escalation-and-tags)

## Production readiness gaps in the ISV demo

These findings cover the application and infrastructure in this repository. The native Teams Phone scenario above uses Microsoft-hosted call handling.

| Area | What the code does today | What to address before serving real callers |
| --- | --- | --- |
| Availability and recovery | The [deployment](infra/main.bicep) pins the backend to one replica. Active calls, event deduplication and the latest handoff live in [process memory](server/main.ts). After a restart, [deadline recovery](server/call-deadline.ts) can hang up a call at expiry, but the desk loses its live session and handoff context. | Design how replicas own calls, persist routing state and handle callbacks across restarts. Exercise replica loss and deployments during active calls, including the caller’s fallback experience. Increasing the replica count alone would leave callbacks reaching processes that do not know the call. [Container Apps reliability guidance](https://learn.microsoft.com/en-us/azure/container-apps/disaster-recovery) |
| Error handling and event delivery | The [call controller](server/main.ts) retries failed hangups every three seconds, discards some media-operation errors, and acknowledges callbacks for unknown sessions. The Event Grid subscription configures an incoming-call filter but no dead-letter destination. | Distinguish transient failures from terminal ones, make repeated events safe across restarts, and alert on calls that need cleanup. Test delayed and duplicate events, failed queue playback and a CCI disconnect mid-sentence. [Event Grid delivery, retry and dead-lettering](https://learn.microsoft.com/en-us/azure/event-grid/delivery-and-retry) |
| Diagnostics and alerting | The server logs call events and its health route reports that the process is running. The [audio bridge](server/cci/connector.ts) drops older queued frames under pressure. The templates define no ACS diagnostic settings, call-quality dashboard or alerts for failed transfers and dropped audio. | Correlate ACS call IDs, CCI sessions and handoffs. Measure time to answer, audio loss, transfer success and hangup failures. Define alert thresholds and a runbook for a caller who hears silence while the health check is green. [ACS Call Automation logs](https://learn.microsoft.com/en-us/azure/communication-services/concepts/analytics/logs/call-automation-logs) |
| Access control and secrets | The backend validates signed ACS callbacks and checks the signed-in desk user against one configured object ID. [Infrastructure](infra/main.bicep) supplies an ACS connection string and shared Event Grid and MCP secrets. The app has no per-user call-creation quota or repository-defined secret rotation procedure. | Threat-model the public ingress and tool endpoints, define agent roles and tenant boundaries, exercise credential rotation, and enforce call-creation limits. The three-minute timer limits one call’s duration, not total concurrent usage. [Securing ACS webhook endpoints](https://learn.microsoft.com/en-us/azure/communication-services/how-tos/call-automation/secure-webhook-endpoint) · [Container Apps architectural best practices](https://learn.microsoft.com/en-us/azure/well-architected/service-guides/azure-container-apps) |
| Customer data | The [caller directory](server/customers.ts) stores names against phone numbers. A number match personalizes a greeting. The [manual voice probe](server/probe.ts) can print transcripts and handoff context. The repository provides no caller-directory retention or deletion workflow. | Verify identity before disclosing real account information. Define which data may enter tools, handoffs and logs, who may read it, and how to redact and delete it. Use synthetic data for probes. |
| Testing and release | The [automated tests](tests/) cover connector messages, roster changes, handoff lookup and webhook validation. The voice probe exercises CCI separately. There is no checked-in CI workflow that places a Teams call, verifies two-way audio or exercises failover under concurrent calls. | Gate releases on repeatable end-to-end, load and failure tests in a dedicated tenant. Include queue timeout, hold and resume, caller abandonment, both participants disconnecting and a backend restart during handoff. [Azure Well-Architected reliability testing](https://learn.microsoft.com/en-us/azure/well-architected/reliability/reliability-test) |

## Set up the ISV cloud demo

The Bicep templates target an existing **VNet-integrated Azure Container Apps environment**. Use an Azure resource group in your chosen European region, the hosting environment's resource group and VNet name, and a subnet that accepts private endpoints. The foundation configures ACS data residency in Europe. Teams and Power Platform have their own geographic settings. You also need Azure deployment and role-assignment permissions, Teams administration access, and maker/admin access to a CCI-enabled Dataverse environment. The templates assume that the Teams, CCI and Azure identity configuration uses the same Entra tenant.

### 1. Provision the Azure foundation and build the image

Sign into the intended Azure subscription with Azure CLI. Set the shell variables below to your resource group and chosen image tag. Run these commands in the repository root:

```sh
az deployment group create -g "$RESOURCE_GROUP" -n foundation -f infra/foundation.bicep
registry=$(az deployment group show -g "$RESOURCE_GROUP" -n foundation --query properties.outputs.registryName.value -o tsv)
principal=$(az deployment group show -g "$RESOURCE_GROUP" -n foundation --query properties.outputs.identityPrincipalId.value -o tsv)
registry_id=$(az acr show -g "$RESOURCE_GROUP" -n "$registry" --query id -o tsv)
az role assignment create --assignee-object-id "$principal" --assignee-principal-type ServicePrincipal --role AcrPull --scope "$registry_id"
az acr build -r "$registry" -t "tpe-cci:$IMAGE_TAG" .
```

The foundation also outputs the ACS **ARM resource ID** for the access helper and its **immutable resource ID** for Teams PowerShell. These identifiers serve different APIs. The optional public build settings `VITE_SERVICE_NUMBER` and `VITE_FEEDBACK_URL` populate the desk's dial-in label and feedback link. Supply them in an ignored `.env.local` for local builds or as Docker build arguments for your own image. Vite embeds these values in the browser bundle.

### 2. Configure Teams Phone and desk sign-in

- Create separate Entra registrations for the Teams calling bot and the single-tenant desk SPA. Register the SPA redirect URI at `https://<app-host>/redirect.html`. The app host is the Container App name followed by the hosting environment’s default domain. Grant admin consent for the delegated ACS permission `TeamsExtension.ManageCalls`. Export `SOFTPHONE_CLIENT_ID` and run `python3 scripts/provision-desk-api.py` with Python's `requests` package installed to expose and pre-authorize the desk's own `AgentDesk.Access` scope. [TPE provisioning and permissions](https://learn.microsoft.com/en-us/azure/communication-services/quickstarts/tpe/teams-phone-extensibility-quickstart)
- Create a Teams resource account associated with the calling bot’s application ID. Assign the Teams Phone Resource Account license and an appropriate usage location. In Teams PowerShell, sign into the intended tenant and run [provision-teams.ps1](scripts/provision-teams.ps1) with `-TenantId`, `-BotAppId`, `-AcsResourceId`, `-ResourceAccountUpn` and `-ServiceNumber`. The helper supports a Calling Plan service number. Use the Microsoft provisioning steps for other PSTN connectivity types. [Teams Phone extensibility setup](https://learn.microsoft.com/en-us/azure/communication-services/quickstarts/tpe/teams-phone-extensibility-quickstart)
- Select a licensed, voice-enabled Teams user for the desk. Grant the resource account and user access to ACS with the commands below. Add `--check` to read back either assignment.

```sh
python3 scripts/acs-access.py "$ACS_ARM_ID" "$TENANT_ID" "$RESOURCE_ACCOUNT_OBJECT_ID"
python3 scripts/acs-access.py "$ACS_ARM_ID" "$TENANT_ID" "$AGENT_OBJECT_ID" --client "$SOFTPHONE_CLIENT_ID"
```

### 3. Publish the voice agent and provision its CCI channel

Create a connector app registration and service principal in the Power Platform tenant. Configure a federated identity credential on that registration for the foundation’s user-assigned managed identity. Use the tenant issuer, the managed identity’s principal ID as the subject, and the Azure AD token exchange audience. The backend exchanges this identity for a token addressed to the connector app. [Universal Connector onboarding and authentication](https://learn.microsoft.com/en-us/contact-center-intelligence/administer/integrate-with-universal-connector#onboard)

To provision the included agent, start with an existing Customer Conversation voice agent suitable as an IVR template in your Dataverse environment. Sign into Azure CLI with an identity authorized to manage the agent, connectors and connections. Supply these environment variables privately:

| Setting | Value |
| --- | --- |
| `DATAVERSE_URL`, `POWER_PLATFORM_ENVIRONMENT_ID` | Dataverse organization origin and Power Platform environment ID |
| `CCI_TEMPLATE_BOT_ID`, `DATAVERSE_PUBLISHER_PREFIX` | Template agent’s Dataverse bot ID and your solution publisher prefix |
| `MCP_ORIGIN`, `MCP_API_KEY` | Public HTTPS origin of the Container App and the same randomly generated secret used for the app's `mcpKey` parameter |

Run `node --import tsx scripts/provision-agent.mts`. This creates or updates the dedicated agent, MCP connection, scenario skills, greeting, and handoff variables, then requests publication. Confirm publication in Copilot Studio. Complete Universal Connector onboarding, associate a voice channel with the published agent, and retain its Microsoft-provisioned WebSocket URL. The backend validates supported European endpoint hosts. [Universal Connector reference](https://learn.microsoft.com/en-us/contact-center-intelligence/administer/integrate-with-universal-connector)

### 4. Deploy the application

Prepare an Azure deployment parameters file under the ignored `.deploy/` directory, using the parameter names in [infra/main.bicep](infra/main.bicep). Populate the following values:

| Parameters | Source |
| --- | --- |
| `hostingGroup`, `hostingEnvironment`, `hostingVnet`, `privateEndpointSubnet`, `appName` | Your existing hosting resources and chosen application name |
| `botAppId`, `softphoneClientId` | Entra application IDs for the Teams calling bot and the desk |
| `resourceAccountId`, `agentObjectId` | Entra **object** IDs of the Teams resource account and human agent |
| `connectorClientId`, `connectorPrincipalId`, `channelUrl` | Connector application ID, its enterprise application object ID, and the provisioned channel URL |
| `imageTag`, `mcpKey`, `deliverySecret` | Built image tag, MCP credential, and independent random Event Grid delivery secret |

```sh
az deployment group create -g "$RESOURCE_GROUP" -n application -f infra/main.bicep \
  --parameters @.deploy/application.parameters.json
```

Use the `softphone` deployment output to open the desk. The template creates the Teams calling bot/channel, filtered Event Grid subscription, private table endpoint, and backend configuration. The backend checks the Event Grid delivery secret, validates ACS callbacks, and requires a delegated token for desk actions. The default `callMode` is `cci`. Use `agent` to test direct human handoff or `tone` to test the ACS return-audio path.

### 5. Verify the setup

1. Open the desk over HTTPS, sign in with the assigned Teams user and grant microphone access.
2. Use the customer softphone or dial the configured Teams service number. Ask for the status of demo order **1042**. The CCI agent should speak the answer using its MCP tool.
3. Ask to speak to a person. Check that the caller hears the queue announcement and that the desk shows the AI summary and intent. Accept, test hold and resume, then hang up. Both ends should disconnect.
4. To check CCI independently of Teams, run `node build/server/probe.js --handoff` inside the configured container. This uses synthetic speech. The checked-in WAV prompts can be regenerated with `QUEUE_SPEECH_ENDPOINT` and [the Azure Speech helper](scripts/generate-queue-audio.py).

Keep tenant-specific runbooks, caller data, generated deployment files, access tokens and secret values in your own private configuration. The source tree carries the infrastructure definitions and synthetic scenarios needed to reproduce the demo.
