import { describe, expect, it } from 'vitest'
import type { OrderWait } from '../../../lib/order-waits/schema'
import { asksCountOf } from './asks-count'
import type { RequestRowModel } from './overview/model'
import type { WaitRow } from './view/overview/LookCards'

const wait = (kind: string, id: string): OrderWait => ({ kind, label: { it: kind, en: kind }, since: '2026-12-01T10:00:00.000Z', late: false, door: { to: 'APPROVAL', id } })
const row = (id: string, mark: WaitRow['mark'] = 'file', href?: string): WaitRow => ({ id, mark, text: id, door: href ? { kind: 'link', words: 'Open', href } : null })
const request = (id: string) => ({ id }) as RequestRowModel
const ids = (rows: readonly { readonly ask: { readonly row: { readonly id: string } } | null }[]) => rows.map((entry) => entry.ask?.row.id ?? null)

describe('N14 "One number everywhere": Asks & changes on the customer\'s page counts what the header counts', () => {
  it('each wait takes its own row; a wait without one is still there; what the header does not count is "also", never a number', () => {
    const count = asksCountOf(
      { forYou: [wait('DESIGN', 'a1'), wait('FILE_CHECK', 'f2'), wait('SAMPLE', 'a3'), wait('COUNTER', 'c4'), wait('QUESTION', 'm5')], onOther: [wait('CUSTOMER_FILE', 'f6'), wait('CHANGE_REQUEST', 'c7')] },
      { you: [row('design', 'approval'), row('lines'), row('file-f2'), row('approval-LEATHER-0', 'approval')], factory: [row('sent', 'sent'), row('file-f6'), row('claim-0', 'problem')], requests: [request('c7'), request('c4')] },
    )
    expect(ids(count.you)).toEqual(['design', 'file-f2', 'approval-LEATHER-0', 'c4', null])
    expect(ids(count.factory)).toEqual(['file-f6', 'c7'])
    expect(count.also.map((ask) => ask.row.id)).toEqual(['lines', 'sent', 'claim-0'])
  })
  it('a task is found by the approval its link names; two designs: one row, and the second from the header\'s list', () => {
    const count = asksCountOf({ forYou: [wait('REPROMISE', 'a9'), wait('DESIGN', 'a1'), wait('DESIGN', 'a2')], onOther: [] }, { you: [row('design', 'approval'), row('task-t1', 'approval', '/p/x/waiting?decide=a9')], factory: [], requests: [] })
    expect(ids(count.you)).toEqual(['task-t1', 'design', null])
    expect(count.also).toEqual([])
  })
  it('"I paid": the factory checks it, so the same payment is not said to be open too', () => {
    const rows = { you: [row('deposit-d1', 'deposit')], factory: [row('told', 'deposit')], requests: [] }
    const told = asksCountOf({ forYou: [], onOther: [wait('PAYMENT_NOTICE', 'n1')] }, rows)
    expect([told.you, ids(told.factory), told.also]).toEqual([[], ['told'], []])
    expect(ids(asksCountOf({ forYou: [wait('DEPOSIT', 'd1')], onOther: [] }, { ...rows, factory: [] }).you)).toEqual(['deposit-d1'])
  })
})
