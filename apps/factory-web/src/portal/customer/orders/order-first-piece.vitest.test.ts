import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { waitingHrefOf } from '../production/model'
import { orderRecordSchema, type OrderRecord } from './api'
import { orderRecord, orderWords, PREFIX } from './design-data'
import { nextStepOf } from './overview/look'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { OverviewTab } from './view/OverviewTab'

/** The factory makes one piece first: the customer's page says so, and that their word is asked before it makes the rest. Made-up data. */
type First = NonNullable<OrderRecord['order']['firstPiece']>
type Status = 'CONFIRMED' | 'IN_PRODUCTION' | 'SHIPPED'
const recordOf = (firstPiece: First | null, status: Status = 'IN_PRODUCTION') => orderRecord({ status, words: CUSTOMER_STATUS_WORDS[status], firstPiece })
function page(record: OrderRecord, locale: 'en' | 'it' = 'en'): string {
  const model = {
    state: 'ready', record, tab: 'overview', prefix: PREFIX, offlineSince: null, notice: null, revision: { state: 'ready', page: null }, reconfirmHeld: null, progress: { state: 'hidden', read: null }, requests: { state: 'ready', items: [] },
    withdrawHeld: null, pay: {}, fileHeld: null, openLine: null, copied: null, dialog: null, production: { state: 'hidden', read: null }, waitingHref: waitingHrefOf(PREFIX),
    files: { read: null, problem: null, selected: [], canShare: false, face: 'customer', notFound: false, portal: { asks: [], may: null } },
  } as unknown as OrderRecordViewModel
  return textOf(render(createElement(OverviewTab, { model, record }), locale))
}
const lineId = orderRecord().lines[0]!.id
const first = (step: First['step'], whole = true): First => ({ step, lineId, whole })

describe('one piece is made first', () => {
  it('the next step says what the factory does, and what it asks of the customer, in both languages', () => {
    const said: Record<First['step'], readonly [string, string]> = {
      MAKING: ['The factory makes one piece first. It asks for your yes before it makes the rest.', 'La fabbrica fa prima un capo solo. Vi chiede il sì prima di fare gli altri.'],
      WAITS: ['The first piece is made. Tell the factory yes, or what to change: then it makes the rest.', 'Il primo capo è fatto. Dite alla fabbrica di sì, o che cosa cambiare: poi fa gli altri.'],
      CHANGE: ['You want a change on the first piece. The rest is not started yet.', 'Volete un cambio sul primo capo. Gli altri non sono ancora iniziati.'],
      YES: ['You said yes to the first piece. The factory makes the rest.', 'Avete detto di sì al primo capo. La fabbrica fa gli altri.'],
    }
    const usual = nextStepOf('production', false, orderWords('en'))
    for (const [step, [en, it]] of Object.entries(said)) {
      const text = page(recordOf(first(step as First['step'])))
      expect(text, step).toContain(en)
      expect(text, step).not.toContain(usual)
      expect(page(recordOf(first(step as First['step'])), 'it'), step).toContain(it)
    }
    expect(page(recordOf(null))).toContain(usual)
  })
  it('of one product of the order only: it names the line; when the pieces left the house nothing is said of it any more', () => {
    const text = page(recordOf(first('WAITS', false)))
    const line = orderRecord().lines[0]!
    expect(text).toContain(`${line.style!.name} · The first piece is made.`)
    expect(page(recordOf(first('WAITS'), 'CONFIRMED'))).toContain('The first piece is made.')
    expect(page(recordOf(first('WAITS'), 'SHIPPED'))).not.toContain('The first piece is made.')
  })
  it('an older read without it, or with a step this page does not know, still opens', () => {
    const { firstPiece: _none, ...older } = recordOf(first('WAITS')).order
    const read = (order: unknown) => orderRecordSchema.parse(JSON.parse(JSON.stringify({ ...recordOf(null), order }))).order.firstPiece
    expect(read(older)).toBeUndefined()
    expect(read({ ...older, firstPiece: { step: 'LATER', lineId, whole: true } })).toBeUndefined()
    expect(read({ ...older, firstPiece: first('WAITS') })).toEqual(first('WAITS'))
  })
})
