import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../lib/record-thread/parts/testing'
import { CUSTOMER_ORDER_STATUSES } from '@nexus/factory-domain/sales/portal-orders/status'
import type { OrderRecord } from './api'
import { mayAskChangeOf, orderBandOf, type OrderBandFacts } from './band'
import { orderRecord, orderWords, PREFIX } from './design-data'
import { AskChangeBody } from './view/AskChangeWindow'

/**
 * owr-s2-36 — look round 6 fixes, part 1, the portal order page (Bianca). Written, not run (Owner rule: checks at the end).
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const FACTS: OrderBandFacts = { ask: { held: null } }
const bandOf = (status: OrderRecord['order']['status'], over: Partial<OrderRecord['order']> = {}) =>
  orderBandOf({ words: orderWords('en'), record: orderRecord({ status, ...over }), prefix: PREFIX, facts: FACTS })

// ---- step 4: C-P3 — a SENT order has no "Ask for a change…" (P/rec.js:79 portal primary; :603 the All changes foot) -------------------
describe('owr-s2-36 step 4 — C-P3: "Ask for a change…" only once the factory confirmed the order', () => {
  it('confirmed, in production, ready (and partly shipped: pieces still at the factory) ask; Sent, shipped, delivered, cancelled do not', () => {
    const asks = CUSTOMER_ORDER_STATUSES.filter((status) => mayAskChangeOf(status))
    expect(asks).toEqual(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'])
    expect(mayAskChangeOf('REQUESTED')).toBe(false)
  })

  it('Your order 8 (Sent, office-typed): no primary in the band at all — no "Ask for a change…", and no "Take it back" (no take-back exists)', () => {
    const band = bandOf('REQUESTED', { subject: null })
    expect(band.actions).toEqual([])
    expect(band.title).toBe('Your order 11') // PR-22: no subject → the number alone
    expect(bandOf('CONFIRMED').actions?.map((action) => action.id)).toEqual(['ask'])
  })

  it('the All changes window\'s "Ask for a change…" foot follows the SAME rule (never on a Sent order)', () => {
    expect(src('./OrderPage.tsx')).toContain('ask: mayAsk && !preview && record !== null && mayAskChangeOf(record.order.status)')
    expect(src('./band.ts')).toContain('const open = mayAskChangeOf(order.status)')
  })
})

// ---- step 5: the portal's small items — "your turn", M-109's "agreed" -------------------------------------------
describe('owr-s2-36 step 5 — "your turn" is the design\'s flag (P/rec.js:531 `flag t-blue`, P/v2.css:78)', () => {
  it('both rows that wait for you mark it with the bordered blue pill; the CSS draws the rule in DS tokens', () => {
    const cards = src('./view/overview/LookCards.tsx')
    expect(cards.match(/<Pill tone="info" className="fw-pord-flag-blue">\{t\('look\.asks\.yourTurn'\)\}<\/Pill>/g)).toHaveLength(3) // N14: + a wait drawn from the header's own list
    expect(cards).not.toContain("<Pill tone=\"info\">{t('look.asks.yourTurn')}</Pill>")
    const css = src('./view/overview/look.css')
    expect(css).toContain('box-shadow: inset 0 0 0 1px var(--nds-grid-tone-blue-rule);')
    expect(css).toContain('font-weight: var(--nds-font-weight-bold);')
  })
})

// ---- step 6: the order page's tasks on the server's own number (owr-s3-21 § 4); owr-s2-43: the approval's kind is the server's own ------
describe('owr-s2-36 step 6 / owr-s2-43 — the order page\'s approval rows: `yours` names the order; the server says the kind', () => {
  it('no work-around is left: the kind is the row\'s `approval` (owr-s3-22 #2514), never read back from the label; approvalKindOf is gone', () => {
    const tasks = src('./order-tasks.ts')
    expect(tasks).not.toContain('approvalLabelOf')
    expect(tasks).not.toContain('approvalKindOf')
    expect(tasks).not.toContain('KIND_RULES')
    expect(tasks).toContain('approval: task.approval ?? null')
  })
})

// ---- the S2 lead's extra (b): M-40 / M-7 / M-47 — the banknote, dd/mm, What you pay under Next dates, facts two by two, the Ask window --
describe('owr-s2-36 (b) — the portal Overview, All changes and Ask for a change as the design', () => {
  it('the deposit row and What you pay carry the design\'s `bank` sprite — the banknote, never the bank building', () => {
    const cards = src('./view/overview/LookCards.tsx')
    expect(cards).toContain('deposit: <Banknote size={16} aria-hidden />,')
    expect(cards).toContain("icon={<Banknote size={16} aria-hidden /> /* owr-s2-36: P/rec.js:114 `icon:'bank'` = the banknote sprite */}")
    expect(cards).not.toContain('Landmark')
  })

  it('Order facts two by two at every width; What you pay on the LEFT under Next dates (P/rec.js:118, :120)', () => {
    expect(src('./view/overview/LookCards.tsx')).toContain('<KeyValues rows={rows} two />')
    const tab = src('./view/OverviewTab.tsx')
    const left = tab.slice(tab.indexOf('<Flow>'), tab.indexOf('</div>', tab.indexOf('<Flow>')))
    expect(left).toContain('<DatesLook')
    expect(left).toContain('<PayLook')
    expect(left.indexOf('<DatesLook')).toBeLessThan(left.indexOf('<PayLook'))
  })

  it('the factory\'s confirmation in the design\'s dd/mm (the day only: the read has no time of day)', () => {
    expect(src('./view/AsksChangesWindow.tsx')).toContain("date: ddmmOf((model.record.milestones.find((step) => step.key === 'CONFIRMED')?.date ?? order.orderDate).slice(0, 10), locale)")
  })

  it('Ask for a change: "Change a line" with the columns icon; the cards\' titles bold in the body\'s dark text (both windows\' cards)', () => {
    const html = render(createElement(AskChangeBody, { model: { open: true, subtitle: 'Your order 14 · Race suits 2027', linesHref: `${PREFIX}/orders/order-14?tab=lines`, askHeld: null, cancelHeld: null }, actions: { onClose: () => undefined } }))
    const line = html.slice(html.indexOf('data-choice="line"'), html.indexOf('data-choice="question"'))
    expect(line).toContain('lucide-columns3')
    expect(line).not.toContain('lucide-kanban')
    expect(src('../../../lib/order-claim/claim-window.css')).toContain('.fw-pord-choice-t > b { font-weight: var(--nds-font-weight-bold); color: var(--nds-text); }')
  })
})
