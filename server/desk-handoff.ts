export const handoffHeader = 'X-MS-Custom-HandoffId'
type LiveDeskCall = { id: string; state: string; serverCallIds: Set<string> }
// The browser Calling SDK returns unpadded base64url. ACS also supplies standard Base64.
function comparableServerId(id: string) {
  return id.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function findDeskCall<T extends LiveDeskCall>(
  calls: Map<string, T>,
  request: { handoffId?: unknown; serverCallId?: unknown },
): T | undefined {
  const eligible = (call: T | undefined) =>
    call && (call.state === 'inviting' || call.state === 'human')
  if (typeof request.handoffId === 'string' && request.handoffId) {
    const call = calls.get(request.handoffId)
    return eligible(call) ? call : undefined
  }
  const id = request.serverCallId
  if (typeof id === 'string' && id)
    return Array.from(calls.values()).find(
      (call) =>
        eligible(call) && call.serverCallIds.has(comparableServerId(id)),
    )
}

export function rememberServerId(ids: Set<string>, id: unknown) {
  if (typeof id === 'string' && id) ids.add(comparableServerId(id))
}
