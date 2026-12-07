import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from './flow-words'
import { lineWhereOf, whereNowOf } from './overview/lines-progress'
import { nowSentenceOf } from './production/flow-now'

/**
 * owr-gh-s2-flow-words (glitch hunt 2026-12-07, research-S2.md T6 T7 (P2), T9 (P3)):
 *   T6  a printed order on a site that makes its basket cards at cutting (a new company: basketsAtPrint off) has no basket yet — Production
 *       now says so, never "Print and start the work…" again.
 *   T7  a line closed short in full (nothing shipped) says "Closed short", never "Ready to ship" (0 released ≥ 0 to ship).
 *   T9  the quote's Lines warnings are read again on the poll / a reconnect (a style released in another tab names no quote).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const progress = (over: Partial<{ ordered: number; released: number; shipped: number; closedShort: number }>) => ({ ordered: 4, inWorkOrders: 4, made: null, released: 0, shipped: 0, invoiced: '0', toShip: 0, closedShort: 0, ...over })

describe('owr-gh-s2-flow-words: true words on the order page and the quote', () => {
  it('T6: printed, no basket → "basket cards at cutting"; not printed → "Print and start" as before', () => {
    expect(nowSentenceOf({ status: 'CONFIRMED', baskets: [], locale: 'en', printed: true })).toEqual({ kind: 'atCutting' })
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: [], locale: 'en', printed: true })).toEqual({ kind: 'atCutting' })
    expect(nowSentenceOf({ status: 'CONFIRMED', baskets: [], locale: 'en', printed: false })).toEqual({ kind: 'noBasket' })
    expect(nowSentenceOf({ status: 'CONFIRMED', baskets: [], locale: 'en' })).toEqual({ kind: 'noBasket' })
    // READY and part shipped keep their own sentence
    expect(nowSentenceOf({ status: 'READY', baskets: [], locale: 'en', printed: true })).toEqual({ kind: 'allReady' })
    expect(read('./view/production/FlowNow.tsx')).toContain('printed: printedOnceOf(order.chain)')
  })

  it('T7: a line closed short in full says Closed short — in Progress by line and in "Where it is now" of a partly shipped order', () => {
    const closed = { id: 'l-2', progress: progress({ closedShort: 4 }) }
    expect(lineWhereOf(closed, [])).toEqual({ kind: 'closed' })
    expect(whereNowOf(closed, [], { life: 'SHIPPED', note: { kind: 'PARTLY_SHIPPED', shipped: 2, total: 6 } } as Parameters<typeof whereNowOf>[2])).toEqual({ kind: 'closed' })
    // a line with pieces still to make keeps its words; one closed short in part with all the rest shipped is Shipped
    expect(whereNowOf({ id: 'l-1', progress: progress({ released: 4 }) }, [], { life: 'SHIPPED', note: { kind: 'PARTLY_SHIPPED', shipped: 2, total: 6 } } as Parameters<typeof whereNowOf>[2])).toEqual({ kind: 'ready' })
    expect(lineWhereOf({ progress: progress({ shipped: 2, closedShort: 2 }) }, [])).toEqual({ kind: 'shipped' })
    expect(read('./view/overview/FlowParts.tsx')).toContain("case 'closed':\n      return <Tag tone=\"neutral\">{f('baskets.closedShort')}</Tag>")
  })

  it('T9: the quote reads its Lines warnings again on the poll, and a failed re-read keeps them', () => {
    expect(read('../../quotes/record/lines-depth/use-depth.tsx')).toMatch(/useLiveChanges\(\{\n\s+onReconnect: \(\) => \{\n\s+if \(tab === 'lines'\) loadWarnings\(\)/)
    expect(read('../../quotes/record/lines-depth/use-depth.tsx')).toContain("setWarnings((known) => (known.status === 'ready' ? known : { status: 'error', problem: readProblem(error) }))")
  })

  it('their words exist in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale][ORDER_FLOW_NS]!
      expect(words['owr.now.atCutting'], `${locale} owr.now.atCutting`).toEqual(expect.any(String))
      expect(words['baskets.closedShort'], `${locale} baskets.closedShort`).toEqual(expect.any(String))
    }
  })
})
