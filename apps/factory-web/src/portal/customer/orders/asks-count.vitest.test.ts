import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { oneNumberOf, waitCountsOf, type WaitDoors } from '../../../lib/order-waits/model'
import type { OrderWait } from '../../../lib/order-waits/schema'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import type { YesTogether } from './use-order-page'
import { asksCountOf, openWaitsOf } from './asks-count'
import type { RequestRowModel } from './overview/model'
import { designHelpOf } from './model'
import { AsksLook, type WaitRow } from './view/overview/LookCards'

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

describe('session 2 PR 4: the new lines asked after Confirm, in "Asks & changes"', () => {
  it('the page and the window both open the Lines tab from their row; any other wait on the factory has no button in the window', () => {
    const lines: OrderWait = { ...wait('NEW_LINES', 'o-1'), door: { to: 'LINES', id: 'o-1' } }
    const doors = { LINES: () => ({ href: '/p/x/orders/o-1?tab=lines' }), APPROVAL: () => ({ href: '/p/x/waiting' }) } as unknown as WaitDoors
    const draw = (inWindow: boolean) => render(createElement(AsksLook, { requests: null, items: [], you: [], factory: [], waits: { rows: { forYou: [], onOther: [lines, wait('ELSE', 'e-1')] }, doors }, inWindow }), 'en')
    for (const inWindow of [false, true]) expect(draw(inWindow), String(inWindow)).toContain('href="/p/x/orders/o-1?tab=lines"')
    expect(draw(false)).toContain('href="/p/x/waiting"')
    expect(draw(true)).not.toContain('href="/p/x/waiting"')
  })
})

// Next round 2026-12-18 (B1, Owner Q3 = A): the portal counts what waits as the office does — what waits for you, else what waits on the factory;
// never both sides added. "Open", the Asks & changes card and the list's chip say that one number (order-waits oneNumberOf).
describe('next round B1 (Q3 = A): one number on both doors — yours, else the factory’s', () => {
  const doors = {} as WaitDoors
  const mine = [wait('DESIGN', 'a1')]
  const theirs = [wait('CHANGE_REQUEST', 'c1'), wait('PROBLEM', 'p1'), wait('CUSTOMER_FILE', 'f1'), wait('NEW_LINES', 'o1')]
  const numbersOf = (html: string) => [...html.matchAll(/fw-pord-sec-n">(\d+)</g)].map((match) => Number(match[1]))
  it('Open: 1 for you and 4 on the factory → 1 (it said 5); none for you → 4; nothing → 0; an older read → null', () => {
    expect(openWaitsOf({ rows: { forYou: mine, onOther: theirs }, doors })).toBe(1)
    expect(openWaitsOf({ rows: { forYou: [], onOther: theirs }, doors })).toBe(4)
    expect(openWaitsOf({ rows: { forYou: [], onOther: [] }, doors })).toBe(0)
    expect(openWaitsOf(null)).toBeNull()
    // The ONE helper the office's page number uses too (record/overview/model.ts orderNumberOf).
    for (const rows of [{ forYou: mine, onOther: theirs }, { forYou: [], onOther: theirs }]) expect(openWaitsOf({ rows, doors })).toBe(oneNumberOf(waitCountsOf(rows)))
  })
  it('the Asks & changes card says that number; each group keeps its own count', () => {
    const card = (forYou: OrderWait[]) => render(createElement(AsksLook, { requests: null, items: [], you: [], factory: [], waits: { rows: { forYou, onOther: theirs }, doors } }), 'en')
    // The card's count, then "On you" and "On the factory" with their own.
    expect(numbersOf(card(mine))).toEqual([1, 1, 4])
    expect(textOf(card(mine))).toContain('1 thing waits for you')
    expect(numbersOf(card([]))).toEqual([4, 4])
  })
  it('"Nothing waits for you" is never said over a thing the customer can do already', () => {
    const card = (you: WaitRow[], inWindow: boolean) => textOf(render(createElement(AsksLook, { requests: null, items: [], you, factory: [], waits: { rows: { forYou: [], onOther: theirs }, doors }, inWindow }), 'en'))
    for (const inWindow of [true, false]) {
      expect(card([], inWindow)).toContain('Nothing waits for you.')
      expect(card([row('task-pay', 'approval', '/p/x/orders/1')], inWindow)).not.toContain('Nothing waits for you.')
      expect(card([row('task-pay', 'approval', '/p/x/orders/1')], inWindow)).toContain('What you can do already stands below.')
    }
  })
  it('the factory draws the graphics only while they can be drawn: not once the pieces are ready', () => {
    const of = (status: string, design: string | null) => designHelpOf({ status, design } as never)
    expect([of('CONFIRMED', 'HELP'), of('IN_PRODUCTION', 'ASKED'), of('CONFIRMED', 'WAITING_YOU')]).toEqual(['HELP', 'ASKED', null])
    for (const status of ['READY', 'PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CANCELLED']) expect(of(status, 'HELP'), status).toBeNull()
  })
})

describe('more than one yes on an order', () => {
  const doors = { APPROVAL: () => ({ href: '/p/x/waiting' }) } as unknown as WaitDoors
  const rows = { forYou: [wait('DESIGN', 'a1'), wait('DESIGN', 'a2'), wait('REPROMISE', 'a9')], onOther: [] }
  const card = (together: YesTogether | null) => render(createElement(AsksLook, { requests: null, items: [], you: [], factory: [], waits: { rows, doors, together } }), 'en')
  const two: YesTogether = { ids: new Set(['a1', 'a2']), words: '2 designs need your yes.', under: 'The factory waits for it.', act: 'Look at all 2…', onOpen: () => undefined }

  it('one row and one button for all that open together; the others keep their own row; the number stays the header’s', () => {
    const html = card(two)
    expect(textOf(html)).toContain('2 designs need your yes.')
    expect(textOf(html)).toContain('Look at all 2…')
    expect(html.match(/Approve the design/g)).toBeNull()
    expect(textOf(html)).toContain('3 things wait for you')
    expect(html.match(/href="\/p\/x\/waiting"/g)).toHaveLength(1)
  })
  it('alone, each keeps its row and its door', () => {
    expect(card(null).match(/href="\/p\/x\/waiting"/g)).toHaveLength(3)
  })
})
