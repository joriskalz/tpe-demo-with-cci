targetScope = 'resourceGroup'

param hostingGroup string
param hostingVnet string
param privateEndpointSubnet string
param appName string
param incomingSubscriptionName string = 'tpe-service-incoming'
param identityName string = 'id-tpe-${uniqueString(resourceGroup().id)}'
param hostingEnvironment string
param botAppId string
param softphoneClientId string
param resourceAccountId string
param agentObjectId string
param connectorClientId string
param connectorPrincipalId string
param channelUrl string
param imageTag string
@secure()
param mcpKey string
@secure()
param deliverySecret string
@allowed(['agent', 'tone', 'cci'])
param callMode string = 'cci'

param region string = resourceGroup().location
var suffix = uniqueString(resourceGroup().id)
resource acs 'Microsoft.Communication/communicationServices@2023-04-01' existing = {
  name: 'acs-tpe-eu-${suffix}'
}
resource env 'Microsoft.App/managedEnvironments@2024-03-01' existing = {
  name: hostingEnvironment
  scope: resourceGroup(hostingGroup)
}
resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: 'tpeci${suffix}'
}
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = {
  name: identityName
}
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: 'kv-tpe-${suffix}'
}
resource deliveryKey 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'event-grid-delivery'
  properties: { value: deliverySecret }
}
module customers 'customers.bicep' = {
  name: 'tpe-customer-directory'
  params: {
    hostingGroup: hostingGroup
    hostingVnet: hostingVnet
    privateEndpointSubnet: privateEndpointSubnet
    identityName: identityName
    location: region
  }
}
var origin = 'https://${appName}.${env.properties.defaultDomain}'
resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: appName
  location: region
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  properties: {
    managedEnvironmentId: env.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: { external: true, targetPort: 8080, transport: 'auto', allowInsecure: false }
      registries: [{ server: registry.properties.loginServer, identity: identity.id }]
      secrets: [
        { name: 'event-grid', value: deliverySecret }
        { name: 'mcp-key', value: mcpKey }
        { name: 'acs-connection', value: acs.listKeys().primaryConnectionString }
      ]
    }
    template: {
      scale: { minReplicas: 1, maxReplicas: 1 }
      containers: [{
        name: 'contact-center'
        image: '${registry.properties.loginServer}/tpe-cci:${imageTag}'
        resources: { cpu: json('0.5'), memory: '1Gi' }
        env: [
          { name: 'PORT', value: '8080' }
          { name: 'CUSTOMER_TABLE_ENDPOINT', value: customers.outputs.endpoint }
          { name: 'MCP_API_KEY', secretRef: 'mcp-key' }
          { name: 'PUBLIC_ORIGIN', value: origin }
          { name: 'TENANT_ID', value: tenant().tenantId }
          { name: 'SOFTPHONE_CLIENT_ID', value: softphoneClientId }
          { name: 'ACS_ENDPOINT', value: 'https://${acs.properties.hostName}' }
          { name: 'ACS_RESOURCE_ID', value: acs.properties.immutableResourceId }
          { name: 'RESOURCE_ACCOUNT_ID', value: resourceAccountId }
          { name: 'AGENT_OBJECT_ID', value: agentObjectId }
          { name: 'CALL_MODE', value: callMode }
          { name: 'ACS_CONNECTION_STRING', secretRef: 'acs-connection' }
          { name: 'EVENT_GRID_SECRET', secretRef: 'event-grid' }
          { name: 'CCI_TENANT_ID', value: tenant().tenantId }
          { name: 'CCI_CLIENT_ID', value: connectorClientId }
          { name: 'CCI_SERVICE_PRINCIPAL_ID', value: connectorPrincipalId }
          { name: 'CCI_MANAGED_IDENTITY_CLIENT_ID', value: identity.properties.clientId }
          { name: 'CCI_CHANNEL_URL', value: channelUrl }
        ]
      }]
    }
  }
}
resource bot 'Microsoft.BotService/botServices@2022-09-15' = {
  name: 'bot-tpe-eu-${suffix}'
  location: region
  sku: { name: 'S1' }
  kind: 'azurebot'
  properties: {
    displayName: 'TPE CCI EU Calling Bot'
    endpoint: '${origin}/api/bot'
    msaAppId: botAppId
    msaAppTenantId: tenant().tenantId
    msaAppType: 'SingleTenant'
  }
}
resource channel 'Microsoft.BotService/botServices/channels@2022-09-15' = {
  parent: bot
  name: 'MsTeamsChannel'
  location: region
  properties: {
    channelName: 'MsTeamsChannel'
    properties: { isEnabled: true, enableCalling: true, callingWebhook: 'https://eventgrid.azure.net' }
  }
}
resource incoming 'Microsoft.EventGrid/eventSubscriptions@2022-06-15' = {
  scope: acs
  name: incomingSubscriptionName
  dependsOn: [app]
  properties: {
    eventDeliverySchema: 'EventGridSchema'
    filter: {
      includedEventTypes: ['Microsoft.Communication.IncomingCall']
      advancedFilters: [{ operatorType: 'StringIn', key: 'data.to.rawId', values: ['28:orgid:${resourceAccountId}'] }]
    }
    destination: {
      endpointType: 'WebHook'
      properties: {
        endpointUrl: '${origin}/api/incoming'
        deliveryAttributeMappings: [{
          name: 'x-demo-delivery'
          type: 'Static'
          properties: { value: deliverySecret, isSecret: true }
        }]
      }
    }
  }
}
output softphone string = origin
