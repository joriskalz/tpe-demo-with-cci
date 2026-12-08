export interface ParticipantId {
  rawId?: string
  phoneNumber?: { value?: string }
  microsoftTeamsUser?: { userId?: string }
  teamsExtensionUser?: { userId?: string }
}
export interface Roster {
  sequence: number
  callerSeen: boolean
  agentSeen: boolean
}
export function observeParticipants(
  roster: Roster,
  participants: { identifier?: ParticipantId; isOnHold?: boolean }[],
  sequence: number,
  caller: ParticipantId,
  agentId: string,
) {
  if (!Number.isSafeInteger(sequence) || sequence <= roster.sequence) return
  roster.sequence = sequence
  const customer = participants.find(
    ({ identifier: id }) =>
      id &&
      ((caller.rawId && caller.rawId === id.rawId) ||
        (caller.phoneNumber?.value &&
          caller.phoneNumber.value === id.phoneNumber?.value)),
  )
  const agent = participants.some(
    ({ identifier: id }) =>
      id &&
      agentId &&
      (id.teamsExtensionUser?.userId?.toLowerCase() === agentId ||
        id.microsoftTeamsUser?.userId?.toLowerCase() === agentId ||
        id.rawId?.toLowerCase().split(/[:_]/).at(-1) === agentId),
  )
  const departed =
    (roster.callerSeen && !customer) || (roster.agentSeen && !agent)
  roster.callerSeen ||= !!customer
  roster.agentSeen ||= agent
  return { departed, agent, customer }
}
