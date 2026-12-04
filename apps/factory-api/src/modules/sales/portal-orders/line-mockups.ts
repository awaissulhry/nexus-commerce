import type { FactoryClient } from '@nexus/factory-db'
import { contentWalledFor } from '../../../platform/files/content-wall'

/**
 * owr-s4-f2b (PRODUCTS row 16, the lead's pick A; moved word for word from ./orders.ts recordMoreOf with S2's yes): per line, its newest
 * artwork file the customer may open — ARTWORK, shared with the party, available, the content wall, a priced one only with prices: its
 * name and pages (no page count is stored, so 1). owr-s2-9c: + its fileId ("Open big": opened through the files' own routes and walls).
 * The portal order page's `mockup` and the prices sheet's line `mockup` read this ONE rule.
 */
export async function lineMockupsOf(client: FactoryClient, partyId: string, lineIds: readonly string[], seesPrices: boolean): Promise<Map<string, { name: string; pages: number; fileId: string }>> {
  const artwork = lineIds.length > 0 ? await client.storedFile.findMany({ where: { recordType: 'SalesOrderLine', recordId: { in: [...lineIds] }, partyId, category: 'ARTWORK', status: 'AVAILABLE', supersededAt: null, visibility: { has: 'PARTNER' }, ...(seesPrices ? {} : { priced: false }) }, select: { id: true, recordId: true, originalName: true }, orderBy: [{ availableAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] }) : []
  const walled = artwork.length > 0 ? await contentWalledFor(client, partyId, artwork.map((file) => file.id)) : new Set<string>()
  // owr-s2-9c (web C's ask 10:25, "Open big"): + the file itself — the customer's own, shared, past the content wall (as above).
  const mockupOf = new Map<string, { name: string; pages: number; fileId: string }>()
  for (const file of artwork) if (!walled.has(file.id) && !mockupOf.has(file.recordId)) mockupOf.set(file.recordId, { name: file.originalName, pages: 1, fileId: file.id })
  return mockupOf
}
