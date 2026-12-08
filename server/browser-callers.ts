import { randomUUID } from 'node:crypto'
import { CommunicationIdentityClient } from '@azure/communication-identity'

const identity = process.env.ACS_CONNECTION_STRING
  ? new CommunicationIdentityClient(process.env.ACS_CONNECTION_STRING)
  : undefined

export interface BrowserCaller {
  id: string
  userId: string
  language: string
  demoNumber?: string
  releasing?: Promise<void>
}
const callers = new Map<string, BrowserCaller>()
const expiry = new Map<string, NodeJS.Timeout>()

export async function issueBrowserCaller(
  language: string,
  demoNumber?: string,
) {
  if (!identity || !process.env.RESOURCE_ACCOUNT_ID)
    throw Error('Caller unavailable')
  const { user, token } = await identity.createUserAndToken(['voip'], {
    tokenExpiresInMinutes: 60,
  })
  const caller = {
    id: randomUUID(),
    userId: user.communicationUserId,
    language,
    demoNumber,
  }
  callers.set(caller.userId, caller)
  expiry.set(
    caller.id,
    setTimeout(
      () => void releaseBrowserCaller(caller.id).catch(() => undefined),
      60 * 60000,
    ).unref(),
  )
  return { id: caller.id, token, teamsAppId: process.env.RESOURCE_ACCOUNT_ID }
}

export function browserCallerFor(from?: {
  rawId?: string
  communicationUser?: { id?: string }
}) {
  return callers.get(from?.communicationUser?.id || from?.rawId || '')
}

export async function releaseBrowserCaller(id: string) {
  const caller = [...callers.values()].find((entry) => entry.id === id)
  if (!caller || !identity) return
  if (!caller.releasing) {
    caller.releasing = identity.deleteUser({ communicationUserId: caller.userId }).then(() => {
      callers.delete(caller.userId)
      clearTimeout(expiry.get(id))
      expiry.delete(id)
    }).catch(error => { caller.releasing = undefined; throw error })
  }
  await caller.releasing
}
