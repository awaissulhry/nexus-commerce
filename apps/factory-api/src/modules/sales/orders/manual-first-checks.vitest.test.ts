import { describe, expect, it, vi } from 'vitest'
import { SIZE_ON_LINE_ONLY } from '@nexus/factory-domain/sales/other-products/custom-size'
import type { CommandTools } from '../../../core/command'
import { makeManualOrderInCommand, type ManualOrderBody } from './manual'

// s2-lines-tabs: the first steps of every order typed by hand and of every Confirm of a draft, run for real up to the company's read (no
// database, made-up ids). The orders themselves are in credit.pg, accept-kinds.pg and other-products.pg.
const body = (over: Partial<ManualOrderBody> = {}): ManualOrderBody => ({ companyId: 'company-a', partyId: 'customer', lines: [{ styleId: 'style', colourwayId: 'black', sizes: [{ size: '50', quantity: 1 }] }], ...over })
const toolsWith = (series: number, permissions: string[]) => {
  const db = {
    // 0: the company's series was closed (one that has none at all makes it with its first order).
    numberSeries: { findMany: vi.fn(async () => [{ companyId: 'company-a', status: series > 0 ? 'ACTIVE' : 'CLOSED' }]) },
    company: { findUnique: vi.fn(async () => null) },
    style: { findUnique: vi.fn(async () => null) },
  }
  const context = { audience: 'office', tenantId: 'tenant', actorId: 'person', requestId: 'request', grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] }
  return { db, tools: { tx: db, now: new Date('2026-12-17T10:00:00Z'), context, audit: vi.fn(), emit: vi.fn(), overridden: vi.fn() } as unknown as CommandTools }
}

describe('an order typed by hand, its first checks', () => {
  it('a company without order numbers is said in words', async () => {
    await expect(makeManualOrderInCommand(toolsWith(0, ['orders.manage']).tools, body(), null)).rejects.toThrow('The company has no active SALES_ORDER number series')
  })

  it('goes on to the plan, for who manages the products and for who does not, with a size kept on the line or none', async () => {
    const custom = { reason: 'Made-up: the rider is tall', codes: [SIZE_ON_LINE_ONLY] }
    for (const permissions of [['orders.manage'], ['orders.manage', 'product.styles.manage']]) {
      for (const override of [undefined, custom]) {
        const { db, tools } = toolsWith(1, permissions)
        await expect(makeManualOrderInCommand(tools, body(override ? { override } : {}), null)).rejects.toThrow('Company not found.')
        expect(db.company.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'company-a' } }))
      }
    }
  })
})
