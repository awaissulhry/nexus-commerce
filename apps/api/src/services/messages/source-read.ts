/** Messages › Settings — the accounts Nexus reads and answers, with their health. READ ONLY. */
import type { HealthView, SourceKind, SourceView } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { bandHealth, healthOf, type HealthSource } from './source-health.js'

export async function readSources(now = new Date()): Promise<{ sources: SourceView[]; band: HealthView[] }> {
  const rows = await prisma.messageSource.findMany({ orderBy: [{ kind: 'asc' }, { label: 'asc' }], include: { connection: { select: { authStatus: true } } } })
  const facts = rows.map((row): HealthSource => ({ ...row, kind: row.kind as SourceKind, connectionStatus: row.connection?.authStatus ?? null }))
  return {
    sources: rows.map((row, i) => ({
      id: row.id, kind: row.kind as SourceKind, connectionId: row.connectionId, label: row.label, markets: row.markets, address: row.address, sendingAddress: row.sendingAddress, isOn: row.isOn,
      lastInAt: row.lastInAt?.toISOString() ?? null, lastReadAt: row.lastReadAt?.toISOString() ?? null, health: healthOf(facts[i], now),
    })),
    band: bandHealth(facts, now),
  }
}
