import type { FactoryClient } from '@nexus/factory-db'
import type { CommandCaller } from '../../core/command'
import type { PartnerRow } from './store'

/**
 * How a customer names the thing we ask about, for a list with pictures ("Race suit 2 · Your order 14"): the product of the line or of the
 * sample round, a Draft or Sent order's own subject, a confirmed order's first product. Only records of the request's own party are read; the
 * order's number is the customer's (portal/tasks/partner-label.ts). Null: nothing better than the kind's name.
 */
export async function namesOfApprovals(system: CommandCaller, rows: readonly Pick<PartnerRow, 'id' | 'partyId' | 'recordType' | 'recordId'>[]): Promise<ReadonlyMap<string, string>> {
  if (rows.length === 0) return new Map()
  return system.withClient(async (client) => {
    const named = new Map<string, string>()
    for (const [recordType, read] of Object.entries(READERS)) {
      const own = rows.filter((row) => row.recordType === recordType)
      for (const partyId of new Set(own.map((row) => row.partyId))) {
        const names = await read(client, partyId, [...new Set(own.filter((row) => row.partyId === partyId).map((row) => row.recordId))])
        for (const row of own) if (row.partyId === partyId && names.get(row.recordId)?.trim()) named.set(row.id, names.get(row.recordId)!.trim())
      }
    }
    return named
  })
}

type Read = (client: FactoryClient, partyId: string, ids: string[]) => Promise<ReadonlyMap<string, string | null>>

const READERS: Readonly<Record<string, Read>> = Object.freeze({
  SalesOrderLine: async (client, partyId, ids) => new Map((await client.salesOrderLine.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, style: { select: { name: true } } } })).map((row) => [row.id, row.style.name] as const)),
  SalesOrder: async (client, partyId, ids) => {
    const lines = await client.salesOrderLine.findMany({ where: { orderId: { in: ids }, partyId }, orderBy: [{ orderId: 'asc' }, { seq: 'asc' }], distinct: ['orderId'], select: { orderId: true, style: { select: { name: true } } } })
    return new Map(lines.map((row) => [row.orderId, row.style.name] as const))
  },
  PortalOrderRequest: async (client, partyId, ids) => new Map((await client.portalOrderRequest.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, subject: true } })).map((row) => [row.id, row.subject] as const)),
  SampleRound: async (client, partyId, ids) => new Map((await client.sampleRound.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, style: { select: { name: true } } } })).map((row) => [row.id, row.style.name] as const)),
  SampleSwatch: async (client, partyId, ids) => new Map((await client.sampleSwatch.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, style: { select: { name: true } } } })).map((row) => [row.id, row.style?.name ?? null] as const)),
  Style: async (client, _partyId, ids) => new Map((await client.style.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((row) => [row.id, row.name] as const)),
})
