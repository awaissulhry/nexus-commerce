import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { blankLogDraft } from './model'
import { logDraftOf } from './use-log-complaint'

/**
 * F-OS-303 (order SHIPMENTS tab; 13-backend §7 "Log a complaint…") — Log complaint, extracted from ComplaintsPage: blank on the
 * Complaints page (`?new=1`); a seed gives one customer, order and shipment (the create takes `shipmentId`). owr-s2-33 (W-14f): the
 * order's Shipments tab no longer opens this big form — it opens the design's ONE "Log a complaint or a return" window (record/claim,
 * through the same POST /quality/complaints); Quality's own page keeps this form. Made-up data only.
 */

const party = { id: 'party-a', code: 'SEED-C1', legalName: 'Seed Customer One', tradeName: null }

describe('the window\'s first draft', () => {
  it('blank on the page; the seed\'s customer, order and shipment from the tab', () => {
    expect(logDraftOf('2026-11-22')).toEqual(blankLogDraft('2026-11-22'))
    expect(logDraftOf('2026-11-22', { party, salesOrderId: 'so-2', shipmentId: 'sh-11' })).toEqual({ ...blankLogDraft('2026-11-22'), partyId: 'party-a', salesOrderId: 'so-2', shipmentId: 'sh-11' })
    expect(logDraftOf('2026-11-22', { party, salesOrderId: 'so-2' })).toMatchObject({ partyId: 'party-a', salesOrderId: 'so-2', shipmentId: '' })
  })
})

describe('one window, one state: ComplaintsPage uses the hook (extracted, never copied); the order page opens the ONE claim window', () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  it('ComplaintsPage keeps no Log complaint state of its own; the order\'s tab no longer mounts this form (owr-s2-33)', () => {
    const page = source('./ComplaintsPage.tsx')
    expect(page).toContain('useLogComplaint({')
    expect(page).not.toMatch(/setLog\(|logComplaint\(|previewComplaint\(/)
    const tab = source('../../sales/orders/record/use-shipments-acts.ts')
    expect(tab).not.toContain('LogComplaintDoor')
    expect(tab).toContain('createElement(OfficeClaimDoor, {')
  })
  // owr-b-30 (look B-33): at the design's 520 the three-column row cut the file box's words — the photos take their own row
  it('the photos field stands on its own full-width row, after the three-column row (never inside it)', () => {
    const view = source('./view/LogComplaintModal.tsx')
    const rows = [...view.matchAll(/<div className="fw-q-form-three">([\s\S]*?)\n {8}<\/div>/g)].map((match) => match[1]!)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row).not.toContain("t('log.photos')")
    expect(view).toContain("<Field label={t('log.photos')}")
  })
})
