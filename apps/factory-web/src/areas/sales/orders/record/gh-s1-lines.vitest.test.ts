import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// gh-s1-lines (glitch hunt 12-07, lane S1): the Lines tab says a charge made the order wait (B7), holds "Ask again" while it runs (B10)
// and sends Make the invoice through the leave guard (B11). What another person's save does to what is typed (B5) and what a pieces cell
// does not take (B9): lines/office-model.vitest.test.ts; no amount is estimated here any more (B12).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('B7 · B10 · B11: what the Lines tab says and holds', () => {
  it('B7: a charge that made the order wait for the customer’s yes says it, with where to ask (en + it)', () => {
    const charge = read('./use-add-charge.ts')
    expect(charge).toContain("if (value?.reapprovalNeededAt && !waitedBefore) base.setNotice({ tone: 'warning', words: { key: 'changesTab.saved.chargeWaitsYes'")
    for (const language of ['en', 'it']) expect(read(`../../../../../messages/${language}/orders.json`), language).toContain('"chargeWaitsYes": "')
  })
  it('B10: Ask again is held while it runs; every end of the ask ends it', () => {
    const draft = read('./lines/use-office-lines.ts')
    expect(draft).toContain('useEffect(() => setAskingAgain(false), [askFailed])')
    expect(draft).toContain('if (askingAgain || !value || askFailed === null) return')
    expect(read('./view/lines/LinesNotices.tsx')).toContain("heldReason={tab.askAgainBusy ? t('held.busy') : null} onClick={() => actions?.onAskAgain?.()}")
  })
  it('B11: Make the invoice goes through the leave guard', () => {
    expect(read('./lines/use-office-lines.ts')).toContain('leaveTo: (href: string) => (latest.current.cells.size === 0 ? go(href) : setLeaving(href)),')
    const page = read('./OrderRecord.tsx')
    expect(page).toContain('onInvoiced: (invoiceId) => leaveToRef.current(`${prefix}/finance/invoices/${invoiceId}?tab=lines`)')
    expect(page).toContain('leaveToRef.current = officeLines.leaveTo')
  })
})
