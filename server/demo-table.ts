import { TableClient } from '@azure/data-tables'
import { ManagedIdentityCredential } from '@azure/identity'

export const demoTable = process.env.CUSTOMER_TABLE_ENDPOINT
  ? new TableClient(
      process.env.CUSTOMER_TABLE_ENDPOINT,
      'Customers',
      new ManagedIdentityCredential({
        clientId: process.env.CCI_MANAGED_IDENTITY_CLIENT_ID,
      }),
      { retryOptions: { maxRetries: 1 } },
    )
  : undefined
