import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../../lib/api/client'
import { giveToDesigner, listDesigners } from './api'
import { CONFIRMED_ROW, DRAFT_ROW, NO_NEWS, PRODUCTION_ROW, SENT_ROW, readRow } from './fixtures'
import { designerPlanOf, orderKeyOf } from './map'

describe('owb-of4 extra step — Give to the designer (bulk on the office sheet)', () => {
  // owr-s2-26 (pin moved; look round 3, C-O6; prototype sheet.js:150 `bulkDesign`: draft, sent, confirmed): an order before production
  // only — a Sent order (waiting for our yes) or a Confirmed one; in production and later: skipped and counted.
  // owr-s2-fl2 (pin moved; full list row 7, the Owner's yes 2026-12-02): a Draft or Sent REQUEST row goes too (the route takes requestIds).
  it('takes Draft and Sent requests and Sent and Confirmed orders not with the designer yet; orders in production or later and the ones already with the designer are skipped and counted', () => {
    const withDesigner = readRow({ id: 'order-9', news: { ...NO_NEWS, withDesigner: true } })
    const waiting = readRow({ id: 'order-3', number: 'SO-2026-0103', life: 'SENT', may: { confirm: false, deleteDraft: false, editLines: null } })
    const shipped = readRow({ id: 'order-4', number: 'SO-2026-0104', life: 'SHIPPED', may: { confirm: false, deleteDraft: false, editLines: null } })
    const rows = [DRAFT_ROW, SENT_ROW, CONFIRMED_ROW, PRODUCTION_ROW, waiting, shipped, withDesigner]
    const plan = designerPlanOf(rows, rows.map(orderKeyOf))
    expect(plan.go.map((row) => row.id)).toEqual([DRAFT_ROW.id, SENT_ROW.id, 'order-1', 'order-3'])
    expect(plan).toMatchObject({ already: 1, other: 2, tooMany: false })
    // a Shipped order ticked alone: the act takes none (the band holds it, greyed, with why)
    expect(designerPlanOf(rows, [orderKeyOf(shipped)]).go).toHaveLength(0)
  })

  it('at most 100 orders at once', () => {
    const rows = Array.from({ length: 101 }, (_, index) => readRow({ id: `order-${index}` }))
    expect(designerPlanOf(rows, rows.map(orderKeyOf)).tooMany).toBe(true)
  })

  // owr-s2-fl2 (pin moved; row 7): ORDER rows go as orderIds, Draft / Sent REQUEST rows as requestIds — ONE call.
  it('calls POST /sales/orders/designer with the order ids, the request ids and the picked person', async () => {
    const calls: Array<{ path: string; body: unknown }> = []
    const api = { post: async (path: string, options?: { body?: unknown }) => (calls.push({ path, body: options?.body }), { added: 3 }) } as unknown as ApiClient
    const rows = [{ id: 'order-1', kind: 'ORDER' as const }, { id: 'request-1', kind: 'REQUEST' as const }, { id: 'order-2', kind: 'ORDER' as const }]
    expect(await giveToDesigner(api, { rows, userId: 'user-7' })).toEqual({ added: 3 })
    expect(calls).toEqual([{ path: '/sales/orders/designer', body: { orderIds: ['order-1', 'order-2'], requestIds: ['request-1'], userId: 'user-7' } }])
  })

  it('the act stands in the bulk bar only for orders.manage (with Confirm and Restrict; owb-of-wf2 O6: no Delete the drafts)', () => {
    const hook = readFileSync(new URL('./use-office-sheet.ts', import.meta.url), 'utf8')
    expect(hook).toMatch(/\.\.\.\(manage\s*\?\s*\[[\s\S]*id: 'designer'/)
  })
})

describe('owr-s2-24 (look W-14c) — "Give to the designer" lists the designers only', () => {
  it('reads GET /sales/orders/designer/people (the office people with the role "designer") and hands its people on', async () => {
    const calls: string[] = []
    const people = [{ id: 'user-2', name: 'Bea Example', me: false }]
    const api = { get: async (path: string, options: { schema: { parse: (value: unknown) => unknown } }) => (calls.push(path), options.schema.parse({ people })) } as unknown as ApiClient
    expect(await listDesigners(api)).toEqual(people)
    expect(calls).toEqual(['/sales/orders/designer/people'])
  })

  it('the window lists them (not the task assignees: every office person) and says so when nobody has the role', () => {
    const view = readFileSync(new URL('./windows/GiveDesignerWindow.tsx', import.meta.url), 'utf8')
    expect(view).toContain('listDesigners(api, control.signal)')
    expect(view).not.toContain('listAssignees')
    expect(view).toContain("people.length === 0 ? (\n        <p className=\"fw-osp-muted\">{t('office.designer.noDesigners')}</p>")
    const en = JSON.parse(readFileSync(new URL('../../../../../../messages/en/orders-sheet.json', import.meta.url), 'utf8')) as { office: { designer: Record<string, string> } }
    const it_ = JSON.parse(readFileSync(new URL('../../../../../../messages/it/orders-sheet.json', import.meta.url), 'utf8')) as { office: { designer: Record<string, string> } }
    expect(en.office.designer.noDesigners).toBe('Nobody has the designer role yet.')
    expect(it_.office.designer.noDesigners).toBeTruthy()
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
