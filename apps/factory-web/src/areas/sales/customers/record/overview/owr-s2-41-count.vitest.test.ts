import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { sidesOf } from './design'

/**
 * owr-s2-41 step 6 (the brief's item 5; honest UI, the lead's yes) — ONE count rule for "what waits on an order". The office order page's
 * Changes badge counts its production read (record/overview/model.ts changesBadgeOf: the requests placed REQUEST on us and on the
 * customer, its open yes, Still to do); the customer's Asks & changes card read other facts (the customer's requests, replies, the
 * customer-waits read, open tasks). The same facts for the customer page would need a NEW per-customer read over every open order's
 * production facts (readOrderProductionFacts + stillToDoOf per order) — too big for this PR — so the order page keeps its number and the
 * customer page DROPS its per-order count: it says WHO each order waits on, never HOW MANY things. Written to run once at READY.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-41 step 6 — never two different numbers for one order\'s waits', () => {
  it('the sides of a row in the design\'s order, words only', () => {
    expect(sidesOf({ onUs: 2, onCustomer: 1, still: 3 })).toEqual(['onUs', 'onCustomer', 'still'])
    expect(sidesOf({ onUs: 0, onCustomer: 0, still: 1 })).toEqual(['still'])
    expect(sidesOf({ onUs: 0, onCustomer: 0, still: 0 })).toEqual([])
  })
  it('the card draws no count of things: no count chip, no "n things" per row, no total; the row opens the order\'s Changes tab (the ONE number)', () => {
    const card = read('../view/overview-design/DesignCards.tsx')
    const asks = card.slice(card.indexOf('export function AsksDesignCard'), card.indexOf('export function PeopleDesignCard'))
    expect(asks).toContain("title={t('orders:overview.requests.title')} count={null} answer={answer}>")
    expect(asks).toContain("<b>{t('customers.overview.design.asks.waitsSome')}</b> {t('customers.overview.design.asks.onOrders', { count: asks.rows.length })}")
    expect(asks).toContain('const parts = sidesOf(row).map((side) => t(`customers.overview.design.asks.side.${side}`, { customer }))')
    expect(asks).toContain("href={orderPath(prefix, row.orderId, 'changes')}")
    expect(asks).not.toContain('thingsOf')
    expect(asks).not.toContain('asks.total')
    expect(read('./design.ts')).not.toContain('readonly total: number')
  })
  it('the order page has ONE number: the Changes badge is the waiting rows of the order\'s own read (N14); an older answer: the card\'s own rows (changesBadgeOf)', () => {
    const model = read('../../../orders/record/overview/model.ts')
    // owr-s2-f3 (P rec.js:57): + P's Still to do rows (`todo`) — still the card's own rows, ONE number.
    expect(model).toContain("export const changesBadgeOf = (card: Pick<WaitingCard, 'onUs' | 'onCustomer' | 'still'> & { readonly todo?: readonly WaitingRow[] }): number => card.onUs.length + card.onCustomer.length + (card.todo ?? []).length + card.still.length")
    expect(read('../../../orders/record/view/OrderRecordView.tsx')).toContain('const changesCount = orderNumberOf(waitRows, waitingCard)') // N14 (owner round 2026-12-17, Session 3; pin moved)
    expect(model).toContain('waits ? oneNumberOf(waits) : card ? changesBadgeOf(card) : null') // orderNumberOf: an older read, the card's rows (next round B1: pin moved — oneNumberOf = yours, else the other side)
  })
  it('the words, en and it; the counted words of the card went', () => {
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['parties'] ?? {}
      for (const key of ['customers.overview.design.asks.waitsSome', 'customers.overview.design.asks.side.onUs', 'customers.overview.design.asks.side.onCustomer', 'customers.overview.design.asks.side.still', 'customers.overview.design.asks.onOrders_one', 'customers.overview.design.asks.onOrders_other']) expect(words[key], `${locale} ${key}`).toBeTruthy()
      for (const gone of ['customers.overview.design.asks.waits_one', 'customers.overview.design.asks.things_other', 'customers.overview.design.asks.onUs']) expect(words[gone], `${locale} ${gone}`).toBeUndefined()
      expect(words['customers.overview.design.asks.side.onCustomer']).toContain('{customer}')
    }
  })
})
