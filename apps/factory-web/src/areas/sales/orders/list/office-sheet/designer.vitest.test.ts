import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../../lib/api/client'
import { giveToDesigner } from './api'
import { CONFIRMED_ROW, DRAFT_ROW, NO_NEWS, PRODUCTION_ROW, SENT_ROW, readRow } from './fixtures'
import { designerPlanOf, orderKeyOf } from './map'

describe('owb-of4 extra step — Give to the designer (bulk on the office sheet)', () => {
  // owr-s2-26 (pin moved; look round 3, C-O6; prototype sheet.js:150 `bulkDesign`: draft, sent, confirmed): an order before production
  // only — a Sent order (waiting for our yes) or a Confirmed one; in production and later: skipped and counted. A REQUEST row: skipped.
  it('takes Sent and Confirmed orders not with the designer yet; requests, orders in production or later and the ones already with the designer are skipped and counted', () => {
    const withDesigner = readRow({ id: 'order-9', news: { ...NO_NEWS, withDesigner: true } })
    const waiting = readRow({ id: 'order-3', number: 'SO-2026-0103', life: 'SENT', may: { confirm: false, deleteDraft: false, editLines: null } })
    const shipped = readRow({ id: 'order-4', number: 'SO-2026-0104', life: 'SHIPPED', may: { confirm: false, deleteDraft: false, editLines: null } })
    const rows = [DRAFT_ROW, SENT_ROW, CONFIRMED_ROW, PRODUCTION_ROW, waiting, shipped, withDesigner]
    const plan = designerPlanOf(rows, rows.map(orderKeyOf))
    expect(plan.go.map((row) => row.id)).toEqual(['order-1', 'order-3'])
    expect(plan).toMatchObject({ already: 1, other: 4, tooMany: false })
    // a Shipped order ticked alone: the act takes none (the band holds it, greyed, with why)
    expect(designerPlanOf(rows, [orderKeyOf(shipped)]).go).toHaveLength(0)
  })

  it('at most 100 orders at once', () => {
    const rows = Array.from({ length: 101 }, (_, index) => readRow({ id: `order-${index}` }))
    expect(designerPlanOf(rows, rows.map(orderKeyOf)).tooMany).toBe(true)
  })

  it('calls POST /sales/orders/designer with the order ids and the picked person', async () => {
    const calls: Array<{ path: string; body: unknown }> = []
    const api = { post: async (path: string, options?: { body?: unknown }) => (calls.push({ path, body: options?.body }), { added: 2 }) } as unknown as ApiClient
    expect(await giveToDesigner(api, { orderIds: ['order-1', 'order-2'], userId: 'user-7' })).toEqual({ added: 2 })
    expect(calls).toEqual([{ path: '/sales/orders/designer', body: { orderIds: ['order-1', 'order-2'], userId: 'user-7' } }])
  })

  it('the act stands in the bulk bar only for orders.manage (with Confirm and Restrict; owb-of-wf2 O6: no Delete the drafts)', () => {
    const hook = readFileSync(new URL('./use-office-sheet.ts', import.meta.url), 'utf8')
    expect(hook).toMatch(/\.\.\.\(manage\s*\?\s*\[[\s\S]*id: 'designer'/)
  })
})

describe('owb-of4 (lead) — the sheet’s bulk Confirm walks THE Confirm window, one order at a time', () => {
  it('no direct confirm call is left; the window is owb-of5’s ConfirmOrderWindow, one per order of the run', () => {
    const hook = readFileSync(new URL('./use-office-sheet.ts', import.meta.url), 'utf8')
    const page = readFileSync(new URL('./OfficeSheetPage.tsx', import.meta.url), 'utf8')
    expect(hook).not.toMatch(/confirmDraft\(/)
    expect(hook).toContain('confirmRunOf(confirmPlanOf(')
    expect(page).toContain("import { ConfirmOrderWindow } from '../../draft/ConfirmOrderWindow'")
    expect(page).toMatch(/<ConfirmOrderWindow key=\{model\.confirmWindow\.requestId\}/)
  })
})

describe('owb-of4 step 4 — Incoming on a phone draws cards', () => {
  it('Incoming keeps the list frame’s phone cards on (it never passes cards={null}) and the Confirm door is 48 px there', () => {
    const view = readFileSync(new URL('../../../inquiries/view/InquiriesView.tsx', import.meta.url), 'utf8')
    const css = readFileSync(new URL('../../../inquiries/inquiries.css', import.meta.url), 'utf8')
    expect(view).not.toMatch(/cards=\{null\}/)
    expect(css).toMatch(/\.fw-inq-confirm\s*\{\s*min-height:\s*48px/)
  })
})
