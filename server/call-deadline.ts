import { demoTable } from './demo-table.js'

export const callLimitMs = 3 * 60_000
const partitionKey = 'callDeadline'

export function saveDeadline(connection: string, endsAt: number) {
  return demoTable?.upsertEntity({ partitionKey, rowKey: connection, endsAt }, 'Replace', {
    abortSignal: AbortSignal.timeout(5000),
  })
}
export async function forgetDeadline(connection: string) {
  try {
    await demoTable?.deleteEntity(partitionKey, connection)
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode !== 404)
      console.warn('Call deadline cleanup deferred', connection)
  }
}

// Re-arm existing calls when the single-replica demo is restarted or replaced.
export async function recoverDeadlines(hangUp: (connection: string) => Promise<void>) {
  if (!demoTable) return
  const scheduled = new Set<string>()
  async function expire(connection: string) {
    try {
      await hangUp(connection)
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode !== 404) {
        setTimeout(() => void expire(connection), 3000).unref()
        return
      }
    }
    await forgetDeadline(connection)
    scheduled.delete(connection)
  }
  async function read() {
    try {
      for await (const row of demoTable!.listEntities<{ endsAt: number }>({
        queryOptions: { filter: "PartitionKey eq 'callDeadline'" },
      })) {
        if (!row.rowKey || scheduled.has(row.rowKey)) continue
        const connection = row.rowKey
        scheduled.add(connection)
        setTimeout(() => void expire(connection), Math.max(0, row.endsAt - Date.now())).unref()
      }
    } catch {
      console.warn('Retrying call deadline recovery')
      setTimeout(() => void read(), 3000).unref()
    }
  }
  await read()
}
