import { SIZE_ON_LINE_ONLY } from '@nexus/factory-domain/sales/other-products/custom-size'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { describe, expect, it, vi } from 'vitest'
import type { CommandTools } from '../../../core/command'
import type { RequestContext } from '../../../core/context'
import { asksToChangeStyles, customSizesFor, targetStopIssues } from './target-overrides'

// s2-lines-tabs (the lead's decision of 2026-12-17): a size the product does not have, on a line of an order. Made-up rows, no database: what
// a person is asked by their right, and that nothing of the product is written for one who may not manage it.
const COMPANY = 'company-a'
const wanted = { styleId: 'style', colourwayId: 'black', sizes: ['50', '58'] }
const rows = (over: { styleStatus?: string; variants?: string[] } = {}) => ({
  style: { findUnique: async () => ({ id: 'style', code: 'SEED-JKT-01', companyId: COMPANY, status: over.styleStatus ?? 'ACTIVE', sizes: ['48', '50', '56'], sizeScaleId: 'scale' }), update: vi.fn(async () => ({ id: 'style' })) },
  colourway: { findFirst: async () => ({ id: 'black', code: 'BLK', status: 'ACTIVE' }), update: vi.fn() },
  size: { findMany: async () => ['48', '50', '52', '54', '56', '58'].map((code) => ({ code })) },
  variant: { findMany: async () => (over.variants ?? ['48', '50', '56']).map((size) => ({ id: `sku-${size}`, size, status: 'ACTIVE' })) },
  $queryRaw: async () => [],
})
const person = (permissions: string[]) => ({ audience: 'office', tenantId: 'tenant', actorId: 'person', requestId: 'request', grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] }) as unknown as RequestContext
const SALES = person(['orders.manage'])
const MANAGER = person(['orders.manage', PRODUCT_STYLES_MANAGE])
const toolsOf = (context: RequestContext, db: ReturnType<typeof rows>) => {
  const overridden = vi.fn()
  return { tools: { tx: db, now: new Date(), context, audit: vi.fn(), emit: vi.fn(), overridden } as unknown as CommandTools, overridden }
}
const issuesFor = (context: RequestContext, db: ReturnType<typeof rows>, override: Parameters<typeof targetStopIssues>[3] = null) => targetStopIssues(db as never, COMPANY, wanted, override, asksToChangeStyles(context, COMPANY))

describe('a size the product does not have, on a line of an order', () => {
  it('asks who manages the products to add it, and anyone else to keep it on the line only', async () => {
    expect((await issuesFor(MANAGER, rows())).map((issue) => issue.path)).toEqual(['override/SIZE_NOT_IN_RANGE', 'override/SIZE_NOT_OFFERED'])
    const asked = await issuesFor(SALES, rows())
    expect(asked.map((issue) => issue.path)).toEqual([`override/${SIZE_ON_LINE_ONLY}`])
    expect(asked[0]!.message).toContain('58 is made as 56')
    expect(asked[0]!.message).toContain('The product’s sizes do not change.')
    expect(await issuesFor(SALES, rows(), { reason: 'Made-up: the rider is tall', codes: [SIZE_ON_LINE_ONLY] })).toEqual([])
  })

  it('never offers a way on that ends in a refusal: an archived style, or a colour without any size, says who can', async () => {
    const archived = await issuesFor(SALES, rows({ styleStatus: 'ARCHIVED' }))
    expect(archived.map((issue) => issue.path)).toEqual(['check/STYLE_ARCHIVED', `override/${SIZE_ON_LINE_ONLY}`])
    expect(archived[0]!.message).toContain('a person who manages the products')
    expect((await issuesFor(SALES, rows({ variants: [] }))).map((issue) => issue.path)).toEqual(['check/SIZE_NOT_OFFERED'])
  })

  it('gone on with by anyone else: the line in the nearest size, the size asked in words, the product as it was', async () => {
    const db = rows()
    const { tools, overridden } = toolsOf(SALES, db)
    const override = { reason: 'Made-up: the rider is tall', codes: [SIZE_ON_LINE_ONLY] }
    const lines = [{ styleId: 'style', colourwayId: 'black', sizes: [{ size: '50', quantity: 1 }] }, null, { styleId: 'style', colourwayId: 'black', sizes: [{ size: '58', quantity: 2, unitPrice: '210' }] }]
    const custom = await customSizesFor(tools, COMPANY, lines, override)
    expect([...custom]).toEqual([[2, { sizes: [{ size: '56', quantity: 2, unitPrice: '210' }], words: '58' }]])
    expect(overridden).toHaveBeenCalledWith({ codes: [SIZE_ON_LINE_ONLY], reason: override.reason })
    expect(db.style.update).not.toHaveBeenCalled()
    // Not named: nothing is converted, the plan asks.
    expect((await customSizesFor(tools, COMPANY, lines, null)).size).toBe(0)
    // The codes of who manages the products pass nothing for them (a 403 before: the dead end).
    expect((await customSizesFor(tools, COMPANY, lines, { reason: 'Made-up: add it', codes: ['SIZE_NOT_IN_RANGE', 'SIZE_NOT_OFFERED'] })).size).toBe(0)
  })

  it('two sizes of one line that become one at another price are never mixed', async () => {
    const { tools } = toolsOf(SALES, rows())
    const line = { styleId: 'style', colourwayId: 'black', sizes: [{ size: '56', quantity: 1, unitPrice: '200' }, { size: '58', quantity: 1, unitPrice: '210' }] }
    await expect(customSizesFor(tools, COMPANY, [line], { reason: 'Made-up: the rider is tall', codes: [SIZE_ON_LINE_ONLY] })).rejects.toMatchObject({ issues: [{ path: 'body/lines/0/sizes' }] })
  })
})
