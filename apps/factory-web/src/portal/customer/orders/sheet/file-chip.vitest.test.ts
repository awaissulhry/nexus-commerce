import { describe, expect, it } from 'vitest'
import { CUSTOMER_ORDER_STATUSES, inChip, ORDER_CHIPS, type OrderChip } from '@nexus/factory-domain/sales/portal-orders/status'
import { fileChipOf, PORTAL_SHEET_FILTERS } from './adapter'
import { sheetChipOf } from '../list-view-model'

/** The Export file of Orders & requests holds the rows of the tab shown (B-TH-246: "the group shown"), as the server's chip says them. */
describe('the Export file follows the tab shown', () => {
  it('each tab asks the server chip of its own name (the drafts are never in the file: their tab asks for every order)', () => {
    for (const tab of PORTAL_SHEET_FILTERS) expect(ORDER_CHIPS, tab).toContain(fileChipOf(tab))
    expect(PORTAL_SHEET_FILTERS.map(fileChipOf)).toEqual(['OPEN', 'SHIPPED', 'DELIVERED', 'ALL', 'ALL'])
  })

  it('under All the file holds delivered and cancelled orders too (the chip it asked before left them out)', () => {
    for (const status of CUSTOMER_ORDER_STATUSES) expect(inChip(fileChipOf('ALL'), status, false), status).toBe(true)
    const old = sheetChipOf(null) as OrderChip
    expect(old).toBe('OPEN')
    expect(inChip(old, 'DELIVERED', false)).toBe(false)
    expect(inChip(old, 'CANCELLED', false)).toBe(false)
  })
})
