/**
 * BULK-1b — the reach count of a channel view names the same unit as its save (lead ruling 12-09): the marketplace
 * context ({channel, marketplace, accountId, locale, aliasKey}), each change's field, column and write target, the
 * listing's version and id. The save's body is the REAL channel writer's (`commitChannelRow`), caught at its sender.
 */
import { describe, expect, it } from 'vitest'
import { commitChannelRow } from '@/app/products/[id]/edit/_studio/sheet/channel/useChannelSheet'
import type { ChannelSheetRow, SheetColumn, StudioCellValue } from '@/app/products/[id]/edit/_studio/sheet/channel/types'
import { rememberReadCells } from '@/design-system/grid/sheet/sheetStamps'
import { channelReachUnits } from './bulkReach'

const PRICE = 'purchasable_offer__our_price'

const cell = (over: Partial<StudioCellValue> = {}): StudioCellValue => ({
  value: 40, source: 'channelExplicit', inheritedFrom: null, inherited: false, layer: 'channel', pinned: true, follows: false, editable: true,
  linkGroupId: null, mapped: null, writeField: PRICE, writeTarget: 'channelListing', writeVerb: 'channel', affectsAllChannels: false, writable: true, ...over,
}) as unknown as StudioCellValue

const row = (aliasId: string | null): ChannelSheetRow => ({
  id: 'p1', rowId: `${aliasId ?? 'primary'}:p1`, sku: 'JACKET-01-M', rowKind: 'variant', isParent: false, parentId: 'fam', aliasId, aliasPosition: 1,
  version: 7, listing: { id: 'l1', version: 82 }, values: { [PRICE]: cell() },
}) as unknown as ChannelSheetRow

const columns = [{ key: PRICE, label: 'Price', writeField: PRICE } as unknown as SheetColumn]

/** The body the real channel save sends for one price cell. */
async function savedBody(r: ChannelSheetRow, coord: { channel: 'AMAZON' | 'EBAY'; marketplace: string; accountId?: string; locale?: string }) {
  let body: Record<string, unknown> | null = null
  await commitChannelRow({ rowId: r.rowId, row: r, expectedVersion: r.version, cells: [{ colId: PRICE, value: 44, intent: 'set' }] } as never, {
    ...coord, familyRows: () => [r],
    bulkSend: async (sent: unknown) => { body = sent as Record<string, unknown>; return new Response(JSON.stringify({ updated: 1, currentVersion: 83, versionOf: 'channelListing' })) },
  } as never)
  return body as unknown as { marketplaceContexts: unknown[]; changes: Array<Record<string, unknown>>; expectedVersion: number; expectedListingId?: string }
}

describe('the reach names the same unit as the channel save', () => {
  it.each([
    ['Amazon IT, main listing', 'AMAZON', 'IT', 'acc-1', 'it', null],
    ['eBay DE, a second listing', 'EBAY', 'DE', undefined, 'de', 'alias-2'],
  ] as const)('%s', async (_name, channel, marketplace, accountId, locale, aliasId) => {
    // Counted first, as at Apply (the save's answer moves the row's listing version on).
    const r = row(aliasId)
    const [reach] = channelReachUnits([{ rowId: r.rowId, colId: PRICE, before: 40, after: 44 }], [r], columns, { channel, market: marketplace, accountId, locale })
    const again = row(aliasId)
    rememberReadCells([again]) // the page's read: its cells carry their stamps
    const saved = await savedBody(again, { channel, marketplace, ...(accountId ? { accountId } : {}), locale })
    expect(reach!.marketplaceContexts).toEqual(saved.marketplaceContexts)
    expect(reach!.expectedVersion).toBe(saved.expectedVersion)
    expect((reach as { expectedListingId?: string }).expectedListingId).toBe(saved.expectedListingId)
    const pick = (c: Record<string, unknown>) => ({ id: c.id, field: c.field, value: c.value, column: c.column, target: c.target, expected: c.expected })
    expect((reach!.changes as Array<Record<string, unknown>>).map(pick)).toEqual(saved.changes.map(pick))
  })
})
