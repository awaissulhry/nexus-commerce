import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LINE_BLK, order } from '../_demo/fixtures'
import type { Order, OrderLine } from '../api'
import { addLines, EMPTY_HISTORY, newLineKey, rebaseDraft, type NewLine } from './lines-draft'
import { lineAmountOf } from './lines-table'

// gh-s1-lines (glitch hunt 12-07, lane S1): the Lines tab keeps a new row in another leather over a re-read (B5), says a charge made
// the order wait (B7), says why a size box does not take a value (B9), holds "Ask again" while it runs (B10), sends Make the invoice
// through the leave guard (B11), and multiplies a price before it rounds (B12).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const production = order('IN_PRODUCTION')
const black = production.lines.find((line) => line.id === LINE_BLK)!
const otherLeather = (over: Partial<NewLine> = {}): NewLine => ({ key: newLineKey(black.styleId, black.colourwayId), styleId: black.styleId, colourwayId: black.colourwayId, colour: 'BLK · Black', style: { code: 'DEMO-JKT-01', name: 'Demo jacket' }, sizes: { '52': 20 }, price: '', description: '', note: '', options: [{ valueId: 'leather-other' }], ...over })

describe('B5: a new row in another leather survives a re-read', () => {
  it('the same model and colour in another leather is kept; the same line in the same leather (another person added it) leaves', () => {
    const mine = addLines(EMPTY_HISTORY, production, [otherLeather()]).draft
    expect(mine.added).toHaveLength(1)
    const moved: Order = { ...production, version: production.version + 1 }
    expect(rebaseDraft(production, moved, mine).draft.added).toHaveLength(1)
    const taken: OrderLine = { ...black, id: 'line-taken', seq: 99, material: { valueId: 'leather-other', name: 'Other leather' } }
    expect(rebaseDraft(production, { ...moved, lines: [...moved.lines, taken] }, mine).draft.added).toHaveLength(0)
  })
})

describe('B12: the estimate multiplies first and rounds once', () => {
  it('12.3456 × 100 pieces is € 1,234.56, not € 1,235.00', () => {
    const row = { kind: 'new', row: otherLeather({ sizes: { '52': 100 }, price: '12.3456' }) } as Parameters<typeof lineAmountOf>[0]
    expect(lineAmountOf(row, EMPTY_HISTORY.draft).now).toBe(123456)
  })
})

describe('B7 · B9 · B10 · B11: what the Lines tab says and holds', () => {
  it('B7: a charge that made the order wait for the customer’s yes says it, with where to ask (en + it)', () => {
    const charge = read('./use-add-charge.ts')
    expect(charge).toContain("if (value?.reapprovalNeededAt && !waitedBefore) base.setNotice({ tone: 'warning', words: { key: 'changesTab.saved.chargeWaitsYes'")
    for (const language of ['en', 'it']) expect(read(`../../../../../messages/${language}/orders.json`), language).toContain('"chargeWaitsYes": "')
  })
  it('B9: a size box says "Whole pieces only" while it holds a value it does not take', () => {
    const table = read('./view/lines/StyleTable.tsx')
    expect(table).toContain("refused={(text) => (piecesOfText(text) === null ? t('lines.cell.wholeOnly') : null)}")
    expect(table).toContain('aria-invalid={invalid || notTaken !== null || undefined}')
    for (const language of ['en', 'it']) expect(read(`../../../../../messages/${language}/orders.json`), language).toContain('"wholeOnly": "')
  })
  it('B10: Ask again is held while it runs; every end of the ask ends it', () => {
    const draft = read('./use-lines-draft.ts')
    expect(draft).toContain('useEffect(() => setAskingAgain(false), [askFailed])')
    expect(draft).toContain('      if (askingAgain) return\n')
    expect(read('./view/LinesTab.tsx')).toContain("heldReason={tab.askAgainBusy ? t('held.busy') : null} onClick={() => actions?.linesTab?.onAskAgain?.()}")
  })
  it('B11: Make the invoice goes through the leave guard', () => {
    expect(read('./use-lines-draft.ts')).toContain('leaveTo: (href: string) => (isEmptyDraft(historyRef.current.draft) ? go(href) : setLeaving(href)),')
    const page = read('./OrderRecord.tsx')
    expect(page).toContain('onInvoiced: (invoiceId) => leaveToRef.current(`${prefix}/finance/invoices/${invoiceId}?tab=lines`)')
    expect(page).toContain('leaveToRef.current = linesDraft.leaveTo')
  })
})
