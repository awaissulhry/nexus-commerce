import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { addressesToRead } from '../../inquiries/catalogue-model'
import { newAddressesOf } from '../confirm-row/new-lines'
import { sameOrder } from '../confirm-row/use-lines'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { addressesNamed, unreadAddressesOf } from './new-addresses'
import { NO_ANSWERS } from './questions'
import { afterRefusal, lateQuestionsOf, notChecked, seen, type ConfirmState } from './use-confirm-order'
import { NewAddresses } from './view/NewAddresses'

/** A new delivery address of the customer: the yes to the order is the yes to it, and only to the one that was read. */
const refusal = (...issues: { path: string; message: string }[]) => new ApiError('conflict', 409, 'conflict', 'made up', null, issues)
const opened: ConfirmState = { promise: '2099-03-01', noDate: false, busy: false, failed: null, look: null, reading: true, sizes: [], answers: NO_ANSWERS, addresses: [] }
const town = { id: 'a-1', version: 1, words: 'Made-up team, Made-up road 7, 12345 Made-up Town, IT' }
const harbour = { id: 'a-2', version: 1, words: 'Made-up team, Made-up road 7, 12345 Made-up Harbour, IT' }
const look = (...newAddresses: (typeof town)[]) => ({ usualDay: null, sizes: [], questions: [], notes: [], newAddresses, lineAddresses: [], held: null, ahead: [] })

describe('the yes to a new delivery address', () => {
  it('the look did not come: the press names nothing and is asked; the address stands above the button, and the second press is its yes', () => {
    const blind = notChecked(opened, true)
    expect(addressesNamed(blind.addresses)).toEqual({})
    const error = refusal({ path: 'address/a-1/1', message: town.words })
    expect(lateQuestionsOf(error, [])).toEqual([]) // no other question, and no "it changed"
    const asked = afterRefusal(blind, { late: [], unread: unreadAddressesOf(error), failed: null, why: [] })
    expect(asked).toMatchObject({ busy: false, failed: null, readAddress: true, addresses: [town] })
    // The look that the refusal started did not come either: the address stays, and the next press names it.
    expect(addressesNamed(notChecked(asked, false).addresses)).toEqual({ addressesRead: [{ id: 'a-1', version: 1 }] })
    // What else that refusal asked stays with it, or the person presses in a circle; another body asks its own.
    const number = { code: 'PO_NUMBER_REQUIRED', words: 'made up', answer: 'TICK' as const }
    const both = afterRefusal(blind, { late: [number], unread: [town], failed: null, why: [] })
    expect([notChecked(both, false).look?.questions, notChecked(both, true).look?.questions]).toEqual([[number], []])
  })
  it('two addresses, one corrected while the window is open: its new words stand there, the other stays as it was read', () => {
    const read = seen(opened, look(town, harbour), [], null, '2098-12-22')
    expect(addressesNamed(read.addresses)).toEqual({ addressesRead: [{ id: 'a-1', version: 1 }, { id: 'a-2', version: 1 }] })
    const error = refusal({ path: 'override/PO_NUMBER_REQUIRED', message: 'made up' }, { path: 'address/a-1/2', message: 'Made-up road 9' })
    expect(lateQuestionsOf(error, [])?.map((question) => question.code)).toEqual(['PO_NUMBER_REQUIRED']) // what else is asked comes with it
    const asked = afterRefusal(read, { late: [], unread: unreadAddressesOf(error), failed: null, why: [] })
    expect(asked.addresses).toEqual([{ id: 'a-1', version: 2, words: 'Made-up road 9' }, harbour])
  })
  it('a refusal looks again: the same order, body and picks are not looked at by themselves', () => {
    const hook = readFileSync(new URL('./use-confirm-order.ts', import.meta.url), 'utf8')
    expect(hook).toContain("if (failed === 'cf.changed' || unread.length > 0) setBack((now) => now + 1)")
  })
  it('it stands in the foot of the window, over the buttons, in full; not among what scrolls', () => {
    const drawn = (asked: boolean) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [ORDER_FLOW_NS]) }, createElement(NewAddresses, { addresses: [town, harbour], asked })))
    for (const words of [town.words, harbour.words, 'says yes to these addresses too']) expect(drawn(false)).toContain(words)
    expect(drawn(true)).toContain('Nothing was sent yet.')
    const view = readFileSync(new URL('./view/ConfirmOrderWindowView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('above={confirm.addresses.length > 0 ? <NewAddresses ')
    expect(readFileSync(new URL('./view/ConfirmQuestions.tsx', import.meta.url), 'utf8')).not.toContain('newAddress.')
    for (const locale of LOCALES) for (const key of ['title', 'words_one', 'words_other', 'readFirst_one', 'readFirst_other']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[`cf.newAddress.${key}`], `${locale} ${key}`).toBeTruthy()
  })
  it('Accept in Incoming and the Confirm of new lines show and name them the same way', () => {
    const record = { request: { newAddresses: [town] } } as unknown as Parameters<typeof addressesToRead>[0]
    expect(addressesToRead(record, {})).toEqual([town])
    expect(addressesToRead(record, { unread: [{ ...town, version: 2, words: 'Made-up road 9' }] })).toEqual([{ id: 'a-1', version: 2, words: 'Made-up road 9' }])
    // Two lines that go to one place: it is said once.
    expect(newAddressesOf([{ newAddress: town }, { newAddress: town }, { newAddress: null }], [harbour])).toEqual([town, harbour])
  })
  it('what was picked for one order never stands in another one of the same page', () => {
    expect([sameOrder('order-a:1', 'order-a:2'), sameOrder('order-a:1', 'order-b:1')]).toEqual([true, false])
    const hook = readFileSync(new URL('../confirm-row/use-lines.ts', import.meta.url), 'utf8')
    expect(hook.indexOf('!sameOrder(before, keepAs)')).toBeLessThan(hook.indexOf('keepTyped(keepAs, typed)'))
  })
})
