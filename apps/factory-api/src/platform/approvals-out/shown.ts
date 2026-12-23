import { productNamesIn, type ReaderLocale } from '../portal/product-name'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandCaller } from '../../core/command'
import type { PartnerRow } from './store'

/**
 * How a customer names the thing we ask about, for a list with pictures ("Race suit 2 · Your order 14"): the product of the line or of the
 * sample round, a Draft or Sent order's own subject, a confirmed order's first product. Only records of the request's own party are read; the
 * order's number is the customer's (portal/tasks/partner-label.ts). Null: nothing better than the kind's name.
 */
export async function namesOfApprovals(system: CommandCaller, rows: readonly Pick<PartnerRow, 'id' | 'partyId' | 'recordType' | 'recordId'>[], locale: ReaderLocale): Promise<ReadonlyMap<string, string>> {
  if (rows.length === 0) return new Map()
  return system.withClient(async (client) => {
    const named = new Map<string, string>()
    for (const [recordType, read] of Object.entries(READERS)) {
      const own = rows.filter((row) => row.recordType === recordType)
      for (const partyId of new Set(own.map((row) => row.partyId))) {
        const names = await read(client, locale, partyId, [...new Set(own.filter((row) => row.partyId === partyId).map((row) => row.recordId))])
        for (const row of own) if (row.partyId === partyId && names.get(row.recordId)?.trim()) named.set(row.id, names.get(row.recordId)!.trim())
      }
    }
    return named
  })
}

type Read = (client: FactoryClient, locale: ReaderLocale, partyId: string, ids: string[]) => Promise<ReadonlyMap<string, string | null>>

/** Each record by the name of its product. */
async function productsOf(client: FactoryClient, locale: ReaderLocale, rows: readonly (readonly [string, string | null])[]): Promise<ReadonlyMap<string, string | null>> {
  const names = await productNamesIn(client, [...new Set(rows.flatMap(([, styleId]) => (styleId ? [styleId] : [])))], locale)
  return new Map(rows.map(([id, styleId]) => [id, styleId ? (names.get(styleId) ?? null) : null]))
}

const READERS: Readonly<Record<string, Read>> = Object.freeze({
  SalesOrderLine: async (client, locale, partyId, ids) => productsOf(client, locale, (await client.salesOrderLine.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, styleId: true } })).map((row) => [row.id, row.styleId])),
  SalesOrder: async (client, locale, partyId, ids) => {
    const lines = await client.salesOrderLine.findMany({ where: { orderId: { in: ids }, partyId }, orderBy: [{ orderId: 'asc' }, { seq: 'asc' }], distinct: ['orderId'], select: { orderId: true, styleId: true } })
    return productsOf(client, locale, lines.map((row) => [row.orderId, row.styleId]))
  },
  PortalOrderRequest: async (client, _locale, partyId, ids) => new Map((await client.portalOrderRequest.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, subject: true } })).map((row) => [row.id, row.subject] as const)),
  SampleRound: async (client, locale, partyId, ids) => productsOf(client, locale, (await client.sampleRound.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, styleId: true } })).map((row) => [row.id, row.styleId])),
  SampleSwatch: async (client, locale, partyId, ids) => productsOf(client, locale, (await client.sampleSwatch.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, styleId: true } })).map((row) => [row.id, row.styleId])),
  Style: (client, locale, _partyId, ids) => productNamesIn(client, ids, locale),
})
