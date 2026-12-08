targetScope = 'resourceGroup'
param location string = resourceGroup().location
param identityName string = 'id-tpe-${uniqueString(resourceGroup().id)}'
var suffix = uniqueString(resourceGroup().id)
resource acs 'Microsoft.Communication/communicationServices@2023-04-01' = {
  name: 'acs-tpe-eu-${suffix}'
  location: 'global'
  properties: { dataLocation: 'Europe' }
}
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'kv-tpe-${suffix}'
  location: location
  properties: {
    tenantId: tenant().tenantId
    sku: {family: 'A', name: 'standard'}
    enableRbacAuthorization: true
    publicNetworkAccess: 'Disabled'
  }
}
resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: 'tpeci${suffix}'
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: identityName
  location: location
}
resource speech 'Microsoft.CognitiveServices/accounts@2024-10-01' = {
  name: 'speech-tpe-cci-eu-${suffix}'
  location: location
  kind: 'SpeechServices'
  sku: { name: 'S0' }
  properties: {
    customSubDomainName: 'speech-tpe-cci-eu-${suffix}'
    disableLocalAuth: true
  }
}

output registryName string = registry.name
output identityPrincipalId string = identity.properties.principalId
output identityClientId string = identity.properties.clientId
output acsArmId string = acs.id
output acsResourceId string = acs.properties.immutableResourceId
