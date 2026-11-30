import { describe, expect, it } from 'vitest'
import { chatOfView, chatReducer, CLOSED, type ChatView } from './state'

/** owr-s1-4 step 4.1 (prototype app.js chatBack :102) — the panel's state: the back order, open at a record, picking leaves find. */
const ORDER = { type: 'SalesOrder', id: 'o1', label: 'SEED-SO-0107' }
const GROUP = { type: 'ChatGroup', id: 'g1', label: 'Leather samples for 2027' }
const run = (view: ChatView, ...actions: Parameters<typeof chatReducer>[1][]) => actions.reduce(chatReducer, view)

describe('the panel state', () => {
  it('closed → the list (the top bar with no record) or one chat (a record page, the band\'s Chat, an arrival)', () => {
    expect(run(CLOSED, { type: 'open' })).toEqual({ kind: 'list' })
    expect(run(CLOSED, { type: 'openAt', chat: ORDER })).toEqual({ kind: 'chat', chat: ORDER })
  })
  it('the back order: person → where it came from · info → chat · find → chat · chat → list', () => {
    const chat = run(CLOSED, { type: 'openAt', chat: ORDER })
    expect(run(chat, { type: 'info' }, { type: 'back' })).toEqual(chat)
    expect(run(chat, { type: 'find' }, { type: 'back' })).toEqual(chat)
    expect(run(chat, { type: 'back' })).toEqual({ kind: 'list' })
    const fromInfo = run(chat, { type: 'info' }, { type: 'person', person: 'u:1' })
    expect(run(fromInfo, { type: 'back' })).toEqual({ kind: 'info', chat: ORDER })
    const fromList = run(CLOSED, { type: 'open' }, { type: 'person', person: 'u:2' })
    expect(run(fromList, { type: 'back' })).toEqual({ kind: 'list' })
    // a person from a person goes back where the first one came from
    expect(run(fromInfo, { type: 'person', person: 'u:3' }, { type: 'back' })).toEqual({ kind: 'info', chat: ORDER })
  })
  it('picking a chat leaves find; close from anywhere', () => {
    const finding = run(CLOSED, { type: 'openAt', chat: ORDER }, { type: 'find' })
    expect(run(finding, { type: 'openAt', chat: GROUP })).toEqual({ kind: 'chat', chat: GROUP })
    expect(run(finding, { type: 'close' })).toEqual(CLOSED)
  })
  it('the chat a view is about; relabel keeps the view and takes the better words', () => {
    expect(chatOfView({ kind: 'list' })).toBeNull()
    expect(chatOfView(run(CLOSED, { type: 'openAt', chat: ORDER }, { type: 'info' }))).toEqual(ORDER)
    const relabelled = run(CLOSED, { type: 'openAt', chat: ORDER }, { type: 'relabel', chat: { ...ORDER, label: 'SEED-SO-0107 · Race suits 2027' } })
    expect(chatOfView(relabelled)!.label).toBe('SEED-SO-0107 · Race suits 2027')
    expect(run(CLOSED, { type: 'relabel', chat: ORDER })).toEqual(CLOSED)
  })
})
