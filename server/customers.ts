import { demoTable as table } from './demo-table.js'
import type { ParticipantId } from './roster.js'

export function normalizePhone(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 48) return
  const number = input
    .trim()
    .replace(/[ ().-]/g, '')
    .replace(/^00/, '+')
  if (/^\+[1-9]\d{1,14}$/.test(number)) return number
}

export function callerAni(from?: ParticipantId) {
  if (!from) return
  if (from.phoneNumber?.value) return normalizePhone(from.phoneNumber.value)
  if (typeof from.rawId === 'string' && from.rawId.startsWith('4:'))
    return normalizePhone(from.rawId.slice(2))
}

export function customerName(input: unknown): string | undefined {
  if (typeof input !== 'string' || /[\u0000-\u001f\u007f]/u.test(input)) return
  const value = input.trim()
  if (value.length && value.length <= 100) return value
}

export async function saveCustomer(phone: string, name: string) {
  if (!table) throw Error('Customer directory is unavailable')
  await table.upsertEntity(
    { partitionKey: 'caller', rowKey: phone, name },
    'Replace',
    { abortSignal: AbortSignal.timeout(5000) },
  )
}

export async function findCustomer(phone: string) {
  if (!table) throw Error('Customer directory is unavailable')
  try {
    const entry = await table.getEntity<{ name: string }>('caller', phone, {
      abortSignal: AbortSignal.timeout(3500),
    })
    return customerName(entry.name)
  } catch (error) {
    if (
      (error as { statusCode?: number }).statusCode === 404 &&
      (error as { code?: string }).code !== 'TableNotFound'
    )
      return
    throw error
  }
}
