import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import type { ProductionRow, Urgency } from '../../production/api'
import { orderActsOf, waitingButtonOf, type ActPerson, type ActTarget } from './model'
import { WaitsButton } from './view/RowActs'

const w = (en: string) => ({ en, it: en })
const urgency = (over: Partial<Urgency> = {}): Urgency => ({ code: 'REGULAR', words: w('Regular'), urgentRank: null, asked: false, askedWords: null, byUs: false, byUsWords: null, locked: false, lockWords: null, ...over })
const row = (over: Partial<ProductionRow> = {}): ProductionRow => ({ id: 'o-1', urgency: urgency(), marks: { onHold: false, paused: false, partlyShipped: false, changePending: false, words: [] }, ...over }) as ProductionRow
const buyer: ActPerson = { mayMark: true, mayAsk: true, mayWrite: true, mayOrder: true, mayDraft: true, mayChat: true, urgencyOn: true, readsWork: true, asks: null, held: null }
const order = (over: Partial<ActTarget> = {}): ActTarget => ({ id: 'o-1', kind: 'ORDER', life: 'IN_PRODUCTION', row: row(), ...over })
const ids = (target: ActTarget, person: ActPerson = buyer) => orderActsOf(target, person).map((act) => act.id)
const why = (id: string, target: ActTarget, person: ActPerson = buyer) => orderActsOf(target, person).find((act) => act.id === id)?.why

describe('the one menu of an order', () => {
  it('in work: the same six, in the same order', () => {
    for (const life of ['CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP'] as const) expect(ids(order({ life })), life).toEqual(['SOONER', 'WAIT', 'WRONG', 'CHANGE', 'CHAT', 'AGAIN'])
  })

  it('after it left: what is wrong, the chat, order again; a sent one is taken back; a refused one is changed and sent again', () => {
    for (const life of ['SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED'] as const) expect(ids(order({ life, row: null })), life).toEqual(['WRONG', 'CHAT', 'AGAIN'])
    expect(ids(order({ kind: 'REQUEST', life: 'SENT', row: null }))).toEqual(['TAKE_BACK', 'CHAT'])
    expect(ids(order({ kind: 'REQUEST', life: 'SENT', row: null, takeBack: false }))).toEqual(['CHAT'])
    expect(ids(order({ kind: 'REQUEST', life: 'WITHDRAWN', refused: true, row: null }))).toEqual(['SEND_AGAIN', 'CHAT'])
    expect(ids(order({ kind: 'DRAFT', life: 'DRAFT', row: null }))).toEqual(['SEND', 'DELETE'])
  })

  it('an urgent one can be made normal again, a waiting one goes on', () => {
    expect(ids(order({ row: row({ urgency: urgency({ code: 'URGENT' }) }) }))[0]).toBe('NOT_URGENT')
    expect(ids(order({ row: row({ marks: { ...row().marks, paused: true } }) }))[1]).toBe('GO_ON')
  })

  it('what cannot be done now is grey and says why', () => {
    expect(why('SOONER', order({ row: row({ urgency: urgency({ asked: true }) }) }))).toEqual({ key: 'why.askedSooner' })
    expect(why('WAIT', order({ row: null }))).toEqual({ key: 'why.notStarted' })
    // a role that does not read the production is not told a state it cannot know
    expect(why('WAIT', order({ row: null }), { ...buyer, readsWork: false, urgencyOn: false })).toBeNull()
  })

  it('what the factory closed for this customer is not there: no grey line about a thing the customer cannot change', () => {
    expect(ids(order({ row: row({ urgency: urgency({ locked: true, lockWords: w('The leather is not here.') }) }) }))).not.toContain('SOONER')
    expect(ids(order({ row: row({ marks: { ...row().marks, onHold: true } }) }))).not.toContain('WAIT')
    expect(ids(order(), { ...buyer, asks: ['CANCEL'] })).not.toContain('WAIT')
    expect(ids(order({ row: row({ marks: { ...row().marks, paused: true } }) }), { ...buyer, asks: ['HOLD'] })).not.toContain('GO_ON')
  })

  it('a preview or no connection holds every act but the chat', () => {
    const held = orderActsOf(order(), { ...buyer, held: 'No connection.' })
    expect(held.filter((act) => act.why === null).map((act) => act.id)).toEqual(['CHAT'])
  })

  it('a role that only reads gets no act it may never do', () => {
    expect(ids(order(), { ...buyer, mayMark: false, mayAsk: false, mayWrite: false, mayOrder: false, mayDraft: false })).toEqual(['CHAT'])
  })
})

describe('the one button that waits', () => {
  const facts = { kind: 'ORDER' as const, asks: 0, forYou: 0, ready: 0, maySend: true, packages: true }

  it('an answer first, then what is ready to send, then what is open; nothing waits: no button', () => {
    expect(waitingButtonOf({ ...facts, asks: 2, ready: 5, forYou: 3 })).toEqual({ kind: 'YES', count: 2 })
    expect(waitingButtonOf({ ...facts, ready: 5, forYou: 3 })).toEqual({ kind: 'PACKAGE', pieces: 5 })
    expect(waitingButtonOf({ ...facts, ready: 5, forYou: 3, packages: false })).toEqual({ kind: 'FOR_YOU', count: 3 })
    expect(waitingButtonOf(facts)).toBeNull()
    expect(waitingButtonOf({ ...facts, kind: 'DRAFT' })).toEqual({ kind: 'SEND' })
    expect(waitingButtonOf({ ...facts, kind: 'DRAFT', maySend: false })).toBeNull()
    // the factory said no: nothing else about it matters
    expect(waitingButtonOf({ ...facts, kind: 'REQUEST', refused: true, forYou: 2 })).toEqual({ kind: 'AGAIN' })
    expect(waitingButtonOf({ ...facts, kind: 'REQUEST', refused: true, maySend: false })).toBeNull()
  })

  it('says which order it is for to a screen reader', () => {
    const html = render(createElement(WaitsButton, { name: 'Your order 14', waits: { kind: 'YES', count: 2 }, onPress: () => undefined }), 'en')
    expect(html).toContain('aria-label="Your order 14: 2 answers needed"')
    expect(textOf(html)).toContain('Yes?')
  })
})

it('every word in both languages, with the same numbers and names in it', () => {
  const en = CATALOGUE.en['portal-order-acts']!
  const it = CATALOGUE.it['portal-order-acts']!
  expect(Object.keys(it).sort()).toEqual(Object.keys(en).sort())
  for (const key of Object.keys(en)) expect((it[key]!.match(/\{\w+\}/g) ?? []).sort(), key).toEqual((en[key]!.match(/\{\w+\}/g) ?? []).sort())
})
