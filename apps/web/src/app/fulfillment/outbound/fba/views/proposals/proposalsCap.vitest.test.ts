/**
 * FBA v3 FW-13 — the capped proposal (board X12): a line carries the run's cap reason (FB-13a `lines[].cap`); a SKU own
 * stock left at 0 is on the card as "waits for own stock" — shown with its reason and refill, never in the totals, never
 * edited or approved. The model, then the markup of its parts (Node, no clicks).
 */
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ usePathname: () => '/fulfillment/outbound/fba', useSearchParams: () => new URLSearchParams('view=proposals') }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const {
  activeLines, capPill, cardSubline, changedLines, editBody, editedTotal, isWaiting, readProposal, runwayProps, tableLines, waitNotice,
  waitOursWords, waitRunwayWords, waitingLines, waitsWords, waterfallSteps,
} = await import('./proposalsModel')
const { CardBand, LineBand, OursCell, RunwayCell, Subline } = await import('./ProposalCard')
type Proposal = NonNullable<ReturnType<typeof readProposal>>

const decode = (s: string) => s.replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

const settings = { packMode: 'CASE_ONLY', rounding: 'UP', daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35, keepBackDays: 14 }
const snap = (band: string, need: number, ours: number, extra: Record<string, unknown> = {}) => ({
  band, cover: 4, need, ours, decision: ours > 0 ? 'PROPOSE' : 'CAPPED', reason: null,
  inputs: { speed: 2.6, settings, amazonSays: { qty: 80, asOf: '2026-12-14T04:00:00Z' }, fbaAvailable: 11 },
  result: { band, need, speed: 2.6, fbaCover: 4, keepBack: 44, limitedBy: 'WAREHOUSE', fbaAvailable: 11, fbaInTransit: 0, warehouseFree: 0, inOpenPlansOrDrafts: 30, ...extra },
  steps: ['Need = 92', 'Send qty = 0 now: capped by own stock'],
})
const ownCap = {
  cappedTo: 0, need: 92,
  reasons: [{ code: 'OWN_STOCK', units: 92, words: 'Capped by own stock: IT-MAIN has 0 free (the 14 d floor is kept for own channels). PO-2662 lands 18 Dec (60).' }],
  refill: { poId: 'po1', poNumber: 'PO-2662', inboundId: null, eta: '2026-12-18', units: 60, words: 'PO-2662 lands 18 Dec (60)' },
}
const raw = {
  id: 'p1', ruleId: 'r1', ruleName: 'IT · every brand', runId: 'run1', market: 'IT', from: { id: 'loc', code: 'IT-MAIN' },
  runDay: '2026-12-14', status: 'PENDING', units: 108, skus: 4, worstBand: 'CRITICAL', planId: null, decidedByName: null, decidedAt: null,
  skipReason: null, expiresAt: '2026-12-17T02:00:00.000Z', createdAt: '2026-12-14T01:00:00.000Z',
  lines: [
    { productId: 'l', sku: 'GALE-JKT-BLK-L', name: 'GALE jacket black L', cases: [{ cases: 2, unitsPerCase: 24 }], units: 48, looseUnits: 0, proposedUnits: 48, skipped: false, snapshot: snap('HIGH', 47, 48, { limitedBy: null }), cap: null },
    { productId: 'v', sku: 'AIREON-VEST-YEL-L', name: 'AIREON vest yellow L', cases: [{ cases: 1, unitsPerCase: 24 }], units: 24, looseUnits: 0, proposedUnits: 24, skipped: false, snapshot: snap('HIGH', 55, 24, { warehouseFree: 24 }),
      cap: { cappedTo: 24, need: 55, reasons: [{ code: 'OWN_STOCK', units: 31, words: 'Capped by own stock: IT-MAIN has 24 free.' }], refill: null } },
    { productId: 'h', sku: 'XAVIA-HLM-WHT-M', name: 'XAVIA helmet white M', cases: [{ cases: 6, unitsPerCase: 6 }], units: 36, looseUnits: 0, proposedUnits: 36, skipped: false, snapshot: snap('REORDER', 31, 36, { limitedBy: null }), cap: null },
    { productId: 'm', sku: 'GALE-JKT-BLK-M', name: 'GALE jacket black M', cases: [], units: 0, looseUnits: 0, proposedUnits: 0, skipped: false, snapshot: snap('CRITICAL', 92, 0), cap: ownCap },
  ],
}
const p = readProposal(raw) as Proposal
const waiting = p.lines.find((l) => l.sku === 'GALE-JKT-BLK-M')!

describe('the cap on a line (FB-13a)', () => {
  it('is read with its reasons and refill; junk is null', () => {
    expect(waiting.cap).toEqual(ownCap)
    expect(p.lines[0].cap).toBeNull()
    expect(readProposal({ ...raw, lines: [{ ...raw.lines[3], cap: { cappedTo: 'x' } }] })!.lines[0].cap).toBeNull()
  })

  it('a 0-unit line own stock holds back waits; a 0 line with no own reason, or a skipped one, does not', () => {
    expect(isWaiting(waiting)).toBe(true)
    expect(waitingLines(p).map((l) => l.sku)).toEqual(['GALE-JKT-BLK-M'])
    expect(isWaiting({ ...waiting, cap: { ...ownCap, reasons: [{ code: 'SKU_LIMIT', units: 92, words: 'x' }] } })).toBe(false)
    expect(isWaiting({ ...waiting, skipped: true })).toBe(false)
  })
})

describe('never in the totals, the edits or approve', () => {
  it('the active lines (what Approve adds) leave it out; the table shows it, worst band first', () => {
    expect(activeLines(p).map((l) => l.sku)).not.toContain('GALE-JKT-BLK-M')
    expect(tableLines(p).map((l) => l.sku)).toEqual(['GALE-JKT-BLK-M', 'GALE-JKT-BLK-L', 'AIREON-VEST-YEL-L', 'XAVIA-HLM-WHT-M'])
  })
  it('an edit on it counts for nothing', () => {
    const edits = { m: { units: 24, chip: 'Too little', other: '' } }
    expect(editedTotal(p, edits)).toBe(108)
    expect(changedLines(p, edits)).toEqual([])
    expect(editBody(p, edits)).toBeNull()
  })
})

describe('the words (X12)', () => {
  it('the card line: "108 units now", then "1 SKU waits for own stock"', () => {
    expect(cardSubline(p, 'Europe/Rome')).toContain('4 SKUs · 108 units now')
    expect(waitsWords(p)).toBe('1 SKU waits for own stock')
    expect(waitsWords({ lines: p.lines.filter((l) => l !== waiting) })).toBeNull()
  })
  it('the amber line: who waits, the run’s own words with the refill, and what happens next', () => {
    const w = waitNotice(waiting)
    expect(w.title).toBe('GALE jacket black M waits for own stock.')
    expect(w.words).toContain('Capped by own stock: IT-MAIN has 0 free (the 14 d floor is kept for own channels). PO-2662 lands 18 Dec (60).')
    expect(w.words).toContain('the run re-checks this SKU when it is received'.replace('the run', 'The run'))
    expect(w.words).toContain('Nothing is sent before that.')
    expect(waitNotice({ ...waiting, cap: { ...ownCap, refill: null } }).words).toContain('No open PO or inbound refills it yet')
  })
  it('Ours: "0 now · re-check 18 Dec" and "Capped · own stock 0"; a cut line keeps "Capped" with its reasons', () => {
    expect(waitOursWords(waiting)).toBe('0 now · re-check 18 Dec')
    expect(waitOursWords({ cap: null })).toBe('0 now')
    expect(capPill(waiting)).toMatchObject({ label: 'Capped · own stock 0' })
    expect(capPill(p.lines[1])).toEqual({ label: 'Capped', title: 'Capped by own stock: IT-MAIN has 24 free.' })
    expect(capPill(p.lines[0])).toBeNull()
  })
  it('the runway hatches what waits: "Waits for own stock · PO-2662 18 Dec"', () => {
    expect(waitRunwayWords(waiting)).toBe('Waits for own stock · PO-2662 18 Dec')
    const r = runwayProps(waiting, 0, 'IT-MAIN')!
    expect(r.cap).toEqual({ units: 0, reason: 'Waits for own stock · PO-2662 18 Dec' })
    expect(r.send.units).toBeGreaterThan(0)
  })
  it('the waterfall goes past Need: "Capped by own stock · IT-MAIN 0 free", "= Ours" 0', () => {
    const steps = waterfallSteps(waiting, null, 'IT-MAIN')!
    expect(steps.slice(-2)).toEqual([
      { id: 'pack', kind: 'step', label: 'Capped by own stock · IT-MAIN 0 free', amount: -92 },
      { id: 'ours', kind: 'total', label: '= Ours', amount: 0, tone: 'good' },
    ])
    // A 0 line that is not waiting still ends at Need, as before.
    const plain = waterfallSteps({ ...waiting, cap: null }, null, 'IT-MAIN')!
    expect(plain[plain.length - 1].id).toBe('need')
  })
})

describe('the parts of its rows (markup)', () => {
  const html = (el: ReactElement) => decode(renderToStaticMarkup(el))
  const none = () => {}

  it('the band under the card: the amber line with its Supply story link, and what Approve does', () => {
    for (const phone of [false, true]) {
      const out = html(createElement(CardBand, { proposal: p, draft: null, phone, heldReason: null, editing: false, onEdit: none, onCancelEdit: none, onOpenDraft: none, onNewDraft: none, newDraftHeld: null, other: null }))
      expect(out).toContain('GALE jacket black M waits for own stock.')
      expect(out).toMatch(/href="\/fulfillment\/outbound\/fba\?view=skus&sku=GALE-JKT-BLK-M&market=IT&tab=supply"/)
      expect(out).toContain('Nothing goes to Amazon until a person presses Send there.')
      expect(out).toContain('Edit quantities')
    }
    expect(html(createElement(Subline, { proposal: p, text: 'x' }))).toContain('1 SKU waits for own stock')
  })

  it('the waiting line: its words and pill, never a number field; another line gets one while editing', () => {
    const ours = (l: typeof waiting) => html(createElement(OursCell, { line: l, value: l.units, onUnits: none }))
    expect(ours(waiting)).toContain('0 now · re-check 18 Dec')
    expect(ours(waiting)).toContain('Capped · own stock 0')
    expect(ours(waiting)).not.toContain('Units of')
    expect(ours(p.lines[0])).toContain('Units of GALE-JKT-BLK-L')
    expect(html(createElement(RunwayCell, { line: waiting, value: 0, proposal: p, phone: false }))).toContain('Waits for own stock · PO-2662 18 Dec')
  })

  it('its Why ends at the cap', () => {
    const out = html(createElement(LineBand, { proposal: p, line: waiting, changed: null, onEdit: none, why: true, edited: null, timeZone: 'Europe/Rome', phone: false, other: null }))
    expect(out).toContain('Capped by own stock · IT-MAIN 0 free')
  })
})
