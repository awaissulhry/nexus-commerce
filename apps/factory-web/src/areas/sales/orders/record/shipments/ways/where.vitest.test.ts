import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../../../lib/api/errors'
import { messagesFor } from '../../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import type { Address } from '../../../../../parties/_shared/api'
import { WhereStep } from './view/WhereStep'
import { addedOf, asksWhere, onlyOne, whereChoices, type WhereModel } from './where'

/** "Where does it go?" in the ship window, when the order was taken before anybody knew. Made-up data. */

const address = (id: string, over: Partial<Address> = {}): Address =>
  ({ id, kinds: ['SHIP_TO'], name: null, line1: 'Via Prova 12', line2: null, postalCode: '41053', city: 'Maranello', province: 'MO', country: 'IT', contactName: null, phone: null, deliveryNotes: null, isDefaultBillTo: false, isDefaultShipTo: false, status: 'ACTIVE', version: 1, createdAt: '', updatedAt: '', ...over }) as Address

describe('the addresses goods may go to', () => {
  it('the usual one first; not one that is archived, is no delivery address, or waits for our look', () => {
    const rows = [address('a'), address('b', { isDefaultShipTo: true, name: 'Shop' }), address('c', { status: 'ARCHIVED' }), address('d', { kinds: ['REGISTERED'] }), address('e', { approval: { status: 'WAITING' } as never })]
    expect(whereChoices({ addresses: rows })).toEqual([
      { id: 'b', name: 'Shop', line: 'Via Prova 12, 41053 Maranello, IT' },
      { id: 'a', name: null, line: 'Via Prova 12, 41053 Maranello, IT' },
    ])
  })
  it('only one: it is taken without a question; none or several: a person says', () => {
    const [one, two] = [{ id: 'a', name: null, line: 'x' }, { id: 'b', name: null, line: 'y' }]
    expect([onlyOne([one]), onlyOne([]), onlyOne([one, two])]).toEqual(['a', null, null])
  })
  it('the one just typed, when goods may go to it', () => {
    expect(addedOf({ addresses: [address('a')] }, { addresses: [address('a'), address('n')] })).toBe('n')
    expect(addedOf({ addresses: [] }, { addresses: [address('n', { kinds: ['REGISTERED'] })] })).toBeNull()
  })
  it('asked for that one refusal of the server, and for no other', () => {
    const refusal = (path: string) => new ApiError('invalid', 400, 'validation_failed', 'x', null, [{ path, message: 'x' }])
    expect(asksWhere(refusal('body/shipToAddressId'))).toBe(true)
    expect(asksWhere(refusal('body/lines'))).toBe(false)
    expect(asksWhere(new Error('x'))).toBe(false)
  })
})

const drawn = (where: WhereModel, locale: 'it' | 'en' = 'it') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['ship-ways', 'shipments', 'warehouse-shipments-depth', 'orders', 'ds-words']) } as never, createElement(WhereStep, { where, busy: false, actions: {} })))
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')

describe('the question in the window', () => {
  it('no address yet: one press types it; else the ones to choose from, and another', () => {
    const none = drawn({ choices: [], mayAdd: true, failed: null })
    expect(none).toContain('Dove va?')
    expect(none).toContain('Scrivi l’indirizzo…')
    const several = drawn({ choices: [{ id: 'a', name: 'Shop', line: 'Via Prova 12' }, { id: 'b', name: null, line: 'Via Prova 14' }], mayAdd: true, failed: null }, 'en')
    expect(several).toContain('Where does it go?')
    expect(several).toContain('Via Prova 14')
    expect(several).toContain('Another address…')
  })
  it('who may not read or add an address is told whom to ask, in place of a dead end', () => {
    expect(drawn({ choices: null, mayAdd: false, failed: 'NO_RIGHT' })).toContain('Chiedilo a chi segue le vendite.')
    // The connection was lost: that is no question of a right, and it is tried again here.
    const lost = drawn({ choices: null, mayAdd: true, failed: 'LOST' }, 'en')
    expect(lost).toContain('Try again')
    expect(lost).not.toContain('role')
  })
})
