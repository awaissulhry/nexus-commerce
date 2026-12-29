import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { groupsOf, tabShown, waitingCount } from '../../finance/invoices/desk/model'
import { workSchema } from '../../finance/invoices/desk/api'
import type { DepositWait } from './api'
import { waitSaid } from './model'
import { InvoiceWaitsView } from './view/InvoiceWaitsView'

/** A paid deposit whose invoice cannot be made is said, with the one place that cures it; and "nothing waits" is never said beside it. */
const WAIT: DepositWait = {
  depositRequestId: 'd1', companyId: 'c1', party: { id: 'p1', name: 'Prova Racing' }, order: { id: 'o1', number: 'SO-0001' }, amount: 369000, currency: 'EUR', paidOn: '2026-12-20', until: '2027-01-01', daysLeft: 3,
  problems: [{ code: 'taxIdentity', path: 'party/taxIdentity', message: 'The customer has no tax details yet.' }], vatFirst: false, byItself: true, mayMake: true,
}
const can = { viewParties: true, manageCompanies: true }
const draw = (wait: DepositWait, locale: 'en' | 'it' = 'en', rights = can) =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['invoice-waits', 'finance-desk', 'finance', 'vat-check']) }, createElement(InvoiceWaitsView, { model: { wait: wait, prefix: '/w/PROVA', can: rights, busy: false, said: null } })))

describe('a paid deposit whose invoice waits', () => {
  it('no tax details: said with the sum and the day, one button to the form that takes them, and that it then goes by itself', () => {
    const html = draw(WAIT)
    expect(html).toMatch(/€.?3,690\.00/)
    expect(html).toContain('href="/w/PROVA/sales/customers/p1?tab=terms&amp;new=identity"')
    expect(html).toContain('3 days left')
    expect(html).toContain('made by itself')
    expect(html).not.toContain('Make the invoice')
    expect(html).not.toContain('The customer has no tax details yet.')
    expect(draw(WAIT, 'it')).toContain('la fattura si fa da sola')
  })
  it('who may not open the customer is told whom to ask; a number series is made in the settings of money', () => {
    expect(waitSaid(WAIT, { prefix: '', can: { viewParties: false, manageCompanies: false } })).toMatchObject({ cures: [], next: 'ask' })
    expect(waitSaid({ ...WAIT, problems: [{ code: 'SERIES', path: 'numbering', message: '' }] }, { prefix: '/w/PROVA', can }).cures[0]?.href).toBe('/w/PROVA/finance/settings')
  })
  it('tax details and the address missing: both are said at once, each with its place; the address said by two checks is one thing', () => {
    const address = [{ code: 'NO_REGISTERED_ADDRESS', path: 'party/NO_REGISTERED_ADDRESS', message: '' }, { code: 'addresses', path: 'party/addresses', message: '' }]
    const both = draw({ ...WAIT, problems: [...WAIT.problems, ...address] })
    expect(both).toContain('new=identity')
    expect(both).toContain('href="/w/PROVA/sales/customers/p1?tab=people#addresses"')
    expect(both.match(/registered office is missing/g)).toHaveLength(1)
    expect(draw({ ...WAIT, problems: address })).not.toContain('A check does not pass')
    expect(draw({ ...WAIT, problems: address }, 'it')).toContain('Manca la sede legale')
  })
  it('a closed month is no missing thing: a person makes it', () => {
    const closed = { ...WAIT, byItself: false, daysLeft: -2, problems: [{ code: 'SOFT_LOCKED', path: 'period/SOFT_LOCKED', message: '' }, { code: 'issueDate', path: 'issueDate', message: '' }] }
    const html = draw(closed)
    expect(html).toContain('The month was closed that day')
    expect(html).toContain('Make the invoice')
    expect(html).toContain('Tell your adviser')
  })
})

describe('the page Invoices', () => {
  const nothing = { asOf: '2026-12-29', goods: { count: 0, rows: [] }, vat: null, refused: null, notSent: null, said: null, late: null, remindersOn: [], drafts: null }
  it('one waits: its group stands first, and the page is To do, not "nothing waits"', () => {
    const work = workSchema.parse({ ...nothing, deposits: { count: 1, rows: [WAIT] } })
    const groups = groupsOf(work, [])
    expect(groups.map((group) => group.kind)).toEqual(['deposit'])
    expect(waitingCount(groups)).toBe(1)
    expect(tabShown({} as never, work, groups)).toBe('todo')
  })
  it('a server that does not send them yet still opens the page', () => {
    expect(workSchema.parse(nothing).deposits).toBeNull()
  })
})
