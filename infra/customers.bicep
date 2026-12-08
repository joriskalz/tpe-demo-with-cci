targetScope = 'resourceGroup'

param hostingGroup string
param hostingVnet string
param privateEndpointSubnet string
param identityName string
param location string = resourceGroup().location

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = {
  name: identityName
}
resource account 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'tpecust${uniqueString(resourceGroup().id)}'
  location: location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    publicNetworkAccess: 'Disabled'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    supportsHttpsTrafficOnly: true
    minimumTlsVersion: 'TLS1_2'
  }
}
resource service 'Microsoft.Storage/storageAccounts/tableServices@2023-05-01' existing = {
  parent: account
  name: 'default'
}
resource directory 'Microsoft.Storage/storageAccounts/tableServices/tables@2023-05-01' = {
  parent: service
  name: 'Customers'
}
var contributor = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3')
resource access 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: directory
  name: guid(directory.id, identity.id, contributor)
  properties: {
    roleDefinitionId: contributor
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}
resource network 'Microsoft.Network/virtualNetworks@2024-05-01' existing = {
  scope: resourceGroup(hostingGroup)
  name: hostingVnet
}
resource subnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' existing = {
  parent: network
  name: privateEndpointSubnet
}
resource privateEndpoint 'Microsoft.Network/privateEndpoints@2024-05-01' = {
  name: 'pe-tpe-customer-table'
  location: location
  properties: {
    subnet: { id: subnet.id }
    privateLinkServiceConnections: [{
      name: 'customer-table'
      properties: { privateLinkServiceId: account.id, groupIds: ['table'] }
    }]
  }
}
resource zone 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: 'privatelink.table.${environment().suffixes.storage}'
  location: 'global'
}
resource networkLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: zone
  name: 'customer-directory-hosting'
  location: 'global'
  properties: {
    virtualNetwork: { id: network.id }
    registrationEnabled: false
    resolutionPolicy: 'NxDomainRedirect'
  }
}
resource dnsGroup 'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@2024-05-01' = {
  parent: privateEndpoint
  name: 'default'
  properties: {
    privateDnsZoneConfigs: [{ name: 'table', properties: { privateDnsZoneId: zone.id } }]
  }
}
output endpoint string = account.properties.primaryEndpoints.table
