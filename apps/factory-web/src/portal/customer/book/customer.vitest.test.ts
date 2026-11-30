import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { createTranslator, flattenMessages } from '../../../lib/i18n/messages'
import { addAddress, changePayment, deliverDirectly, eraseCustomer, patchContact, takeOutPayment } from './api'
import { customerTabOf } from './CustomerPage'
import { MARCO } from './fixtures'
import { cellPatch } from './model'
import { changeWords } from './view/CustomerBody'

/**
 * owr-s3-3 — the brand customer page (design rec.js ccBand + ccBody, R33 a; walks 30, 31, 32, 41): its address and doors, the calls of its
 * acts (builder S's routes), its tabs (Money only with prices), the history words and a typed cell's body. Written, not run (Owner rule).
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const PARTY = join(HERE, '../../../app/(portal)/p/[party]')
const words = (locale: 'en' | 'it') => createTranslator(locale, flattenMessages(JSON.parse(readFileSync(join(HERE, `../../../../messages/${locale}/portal-book.json`), 'utf8'))))

function recording(answer: unknown) {
  const calls: { method: string; path: string; body?: unknown; query?: unknown }[] = []
  const api: ApiClient = {
    request: async (method, path, options) => {
      calls.push({ method, path, body: options?.body, query: options?.query })
      return (options?.schema ? options.schema.parse(answer) : answer) as never
    },
    get: async (path, options) => {
      calls.push({ method: 'GET', path, query: options?.query })
      return (options?.schema ? options.schema.parse(answer) : answer) as never
    },
    post: async (path, options) => {
      calls.push({ method: 'POST', path, body: options?.body })
      return (options?.schema ? options.schema.parse(answer) : answer) as never
    },
    bytes: async () => new Uint8Array(),
  }
  return { api, calls }
}

describe('owr-s3-3 — the address and its doors', () => {
  it('/customers/<id> draws the book\'s customer page through BookRoute (the customer portal, portal.brandCustomers.view, the gate)', () => {
    const page = readFileSync(join(PARTY, 'customers/[customerId]/page.tsx'), 'utf8')
    expect(page).toContain('<BookRoute page="customer" customerId={customerId} />')
    expect(page).not.toContain('NotBuiltYet')
    const route = readFileSync(join(HERE, 'BookRoute.tsx'), 'utf8')
    expect(route).toContain("if (page === 'customer') return <CustomerPage customerId={customerId} money={money} />")
  })

  it('the tabs: Overview · Work · Money (only with prices) · People & addresses; an unknown tab opens Overview', () => {
    expect(customerTabOf('work', true)).toBe('work')
    expect(customerTabOf('people', false)).toBe('people')
    expect(customerTabOf('money', true)).toBe('money')
    expect(customerTabOf('money', false)).toBe('overview')
    expect(customerTabOf('history', true)).toBe('overview')
    expect(customerTabOf(null, true)).toBe('overview')
  })

  it('the page keeps the book private: no live channel, no search, no thread, no office path; New order is the ONE main button', () => {
    const page = readFileSync(join(HERE, 'CustomerPage.tsx'), 'utf8')
    expect(page).not.toMatch(/usePortalLive|\/search|threads|\/sales\/|\/w\//)
    expect(page).toContain("variant: 'primary' as const")
    expect((page.match(/variant: 'primary'/g) ?? []).length).toBe(1)
  })
})

describe('owr-s3-3 — the acts speak builder S\'s routes', () => {
  it('an address added, a contact cell, Deliver directly, a payment changed and taken out, the GDPR erase', async () => {
    const id = MARCO.id
    const { api, calls } = recording({ customer: MARCO, erased: true, keptOnDeliveryNotes: 1, words: { it: 'Cancellato.', en: 'Erased.' } })
    await addAddress(api, id)
    await patchContact(api, 'c-k1', 2, { phone: '' })
    await deliverDirectly(api, 'o-k1', true)
    await changePayment(api, 'p-k1', 1, { amount: 25_000, paidOn: '2026-11-30', method: 'CARD', note: '' })
    await takeOutPayment(api, 'p-k1', 1)
    expect((await eraseCustomer(api, id, 3)).keptOnDeliveryNotes).toBe(1)
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `POST /portal/brand-book/customers/${id}/addresses`,
      'PATCH /portal/brand-book/contacts/c-k1',
      'POST /portal/brand-book/customer-orders/o-k1/deliver-to',
      'PATCH /portal/brand-book/payments/p-k1',
      'POST /portal/brand-book/payments/p-k1/take-out',
      `POST /portal/brand-book/customers/${id}/erase`,
    ])
    expect(calls[0]!.body).toEqual({})
    expect(calls[1]!.body).toEqual({ version: 2, phone: '' })
    expect(calls[2]!.body).toEqual({ on: true })
    expect(calls[3]!.body).toEqual({ version: 1, amount: 25_000, paidOn: '2026-11-30', method: 'CARD', note: null })
    expect(calls[4]!.body).toEqual({ version: 1 })
    expect(calls[5]!.body).toEqual({ version: 3 })
  })

  it('the Delete window of ONE customer in use offers the erase (GDPR art. 17): the orders stay, the personal data goes', () => {
    const page = readFileSync(join(HERE, 'CustomerPage.tsx'), 'utf8')
    expect(page).toContain('onErase={() => void onErase()}')
    const bin = readFileSync(join(HERE, 'view/DeleteWindow.tsx'), 'utf8')
    expect(bin).toContain("const erasable = count === 1 && archived === 1 && !!onErase")
    expect(words('en')('bin.choiceErase')).toBe('Erase the personal data')
    expect(words('en')('bin.choiceEraseSub')).toContain('The orders stay; the name, contacts and addresses go.')
  })

  it('a typed cell sends ONE field; an emptied cell sends \'\' (the contract\'s clear)', () => {
    expect(cellPatch('city', 'Torino')).toEqual({ city: 'Torino' })
    expect(cellPatch('email', '')).toEqual({ email: '' })
  })
})

describe('owr-s3-3 — the words', () => {
  it('"What changed" words every key of the server (CHANGE_KEYS) and a part\'s cell; an unknown key stays as it is', () => {
    const t = words('en')
    expect(changeWords(t, 'payment.part')).toBe('Part payment received')
    expect(changeWords(t, 'order.saleAmount')).toBe('You sell it for')
    expect(changeWords(t, 'contact.phone')).toBe('Contact · Phone (WhatsApp)')
    expect(changeWords(t, 'address.city')).toBe('Address · City')
    expect(changeWords(t, 'link.label')).toBe('Link · Name (Instagram, their site…)')
    expect(changeWords(t, 'something.new')).toBe('something.new')
    expect(changeWords(words('it'), 'payment.takenOut')).toBe('Pagamento tolto')
    for (const key of ['customer.new', 'customer.name', 'customer.kind', 'customer.note', 'customer.archived', 'customer.back', 'customer.deleted', 'customer.erased', 'contact.added', 'contact.removed', 'address.added', 'address.removed', 'address.delivery', 'link.added', 'link.removed', 'order.linked', 'order.movedAway', 'order.saleAmount', 'deliver.on', 'deliver.off', 'payment.full', 'payment.part', 'payment.changed', 'payment.takenOut', 'book.exported'])
      expect(changeWords(t, key), key).not.toBe(key)
  })

  it('the design\'s words of the page (walk 41, 31): the tabs, the sections, the take-out window', () => {
    const t = words('en')
    expect(['overview', 'work', 'money', 'people'].map((tab) => t(`page.tab.${tab}`))).toEqual(['Overview', 'Work', 'Money', 'People & addresses'])
    expect(t('ov.stands', { name: 'Marco Milano' })).toBe('Where Marco Milano stands')
    expect(t('ov.texts')).toBe('A message with the text ready')
    expect(t('money.payments')).toBe('Payments you received')
    expect(t('off.title')).toBe('Take this payment out?')
    expect(t('page.delete')).toBe('Delete the customer…')
    expect(t('page.bringBack')).toBe('Bring back from the archive')
    expect(t('page.foot')).toBe('Your own book. The factory does not see this page.')
  })
})
