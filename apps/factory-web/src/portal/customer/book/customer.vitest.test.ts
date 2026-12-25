import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ApiClient } from '../../../lib/api/client'
import { createTranslator, flattenMessages, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { addAddress, changePayment, deliverDirectly, eraseCustomer, patchContact, takeOutPayment, type BookChange, type BookCustomer } from './api'
import { customerTabOf } from './CustomerPage'
import { bandKeyOf } from '../../shell/frame'
import { MARCO } from './fixtures'
import { BOOK_NS, cellPatch } from './model'
import { changeValue, changeWords, CustomerBody, type CustomerBodyModel, type CustomerTab } from './view/CustomerBody'
import { talkLabelsOf } from './view/parts'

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

describe('owr-s3-8 — the look round (LF2/look/S3.md C-1 … C-21)', () => {
  const read = (file: string) => readFileSync(join(HERE, file), 'utf8')
  const euro = (minor: number) => `€ ${minor / 100}`

  it('"What changed" says the server\'s codes and an order\'s number in words (C-11, C-18): never NOT_PAID, IN_USE or a bare 2', () => {
    const t = words('en')
    expect(changeValue(t, { what: 'payment.part', isMoney: true }, 'NOT_PAID', euro)).toBe('Not paid')
    expect(changeValue(t, { what: 'payment.full', isMoney: true }, 'NO_SALE', euro)).toBe('No sale yet')
    expect(changeValue(t, { what: 'payment.full', isMoney: true }, 'PART_PAID', euro)).toBe('Part paid')
    expect(changeValue(t, { what: 'payment.part', isMoney: true }, 50000, euro)).toBe('€ 500')
    expect(changeValue(t, { what: 'customer.archived', isMoney: false }, 'IN_USE', euro)).toBe('In use')
    expect(changeValue(t, { what: 'customer.archived', isMoney: false }, 'ARCHIVE', euro)).toBe('Archive')
    expect(changeValue(t, { what: 'order.linked', isMoney: false }, 2, euro)).toBe('Your order 2')
    expect(changeValue(t, { what: 'customer.kind', isMoney: false }, 'TEAM', euro)).toBe('Team')
    expect(changeValue(t, { what: 'customer.new', isMoney: false }, null, euro)).toBe('—')
    expect(changeValue(words('it'), { what: 'customer.archived', isMoney: false }, 'IN_USE', euro)).toBe('In uso')
    expect(read('CustomerPage.tsx')).toContain('formatDayTime(iso, { locale })')
  })

  it('a talk text names an order without a subject by its number, never by empty quotes (C-11)', () => {
    const t = words('en')
    expect(t('talk.statusNum', { first: 'Marco', number: '2', life: 'shipped' })).toBe('Hello Marco, your order 2 is now: shipped. We tell you when it ships.')
    expect(t('talk.shippedNum', { first: 'Marco', number: '2' })).toBe('Hello Marco, your order 2 is shipped. Please tell us when it arrives.')
    expect(words('it')('talk.statusNum', { first: 'Marco', number: '2', life: 'spedito' })).toContain('il tuo ordine 2')
    const texts = read('words.ts')
    expect(texts).toContain("subject ? t('talk.status', { first, subject, life }) : tidy(t('talk.statusNum', { first, number, life }))")
  })

  it('the grid: columns grow with the room, plain column names, the first row in the archive too, the selection band with Clear (C-1, C-3, C-19)', () => {
    const grid = read('view/CustomersGrid.tsx')
    expect(grid).toContain('flex: CUSTOMER_WIDTHS[id],')
    expect(grid).toContain('minWidth: CUSTOMER_WIDTHS[id],')
    expect(grid).not.toContain('withGroupHeaderClass')
    expect(grid).toContain("const head: Row[] = props.context.mayManage ? [{ key: 'N', kind: 'N' }] : []")
    expect(grid).toContain("{t('grid.clear')}")
    expect(grid).toContain('api.deselectAll()')
    expect(grid).toContain('<Eye size={12} aria-hidden />')
    expect(read('view/PaymentsGrid.tsx')).toContain('<BulkBand t={t} count={props.selectedCount} onClear={onClear}>')
    expect(read('view/PaymentsGrid.tsx')).not.toContain('withGroupHeaderClass')
    expect(read('CustomersPage.tsx')).not.toContain('GridSelectionActions')
    expect(words('en')('grid.bulkLabel')).toBe('Actions for the selected rows')
  })

  it('the parts as the design draws them: the mobile-phone mark, the shared window tile, Work 0, the frameless Delete (C-1, C-4, C-15, C-20)', () => {
    expect(read('view/parts.tsx')).toContain('<Smartphone size={15} aria-hidden />')
    const bin = read('view/DeleteWindow.tsx')
    expect(bin).toContain('icon={Trash2}')
    expect(bin).toContain('tone="red"')
    expect(read('view/PayOffWindow.tsx')).toContain('icon={X}')
    const page = read('CustomerPage.tsx')
    expect(page).toContain("count: record.orders.length, href: customerHref(prefix, record.id, 'work')")
    expect(page).toContain('<Button variant="link" onClick={() => setDeleting(true)}>')
    expect(read('view/CustomerBody.tsx')).toContain('<PayFlag money={m} plain />')
  })
})

describe('owr-s3-8b — the customer band\'s face (PortalBand.face; look C-11, C-12, C-14, C-17, C-18, C-20)', () => {
  const read = (file: string) => readFileSync(join(HERE, file), 'utf8')

  it('the shell has the additive slot: badge where no picture stands, meta and lead first in theirs', () => {
    const frame = read('../../shell/frame.tsx')
    expect(frame).toContain('face?: PortalBandFace | null')
    expect(frame).toMatch(/export interface PortalBandFace \{\s+readonly badge\?: ReactNode\s+readonly meta\?: ReactNode\s+readonly lead\?: ReactNode\s+\}/)
    const shell = read('../../shell/view/PortalShellView.tsx')
    expect(shell).toContain('badge={bandPicture ?? face?.badge ?? undefined}')
    expect(shell).toContain('{face?.meta ?? null}')
    expect(shell).toContain('{face?.lead ?? null}')
    // a face holds elements: the band's key counts them by what they draw (never a circular owner)
    const key = bandKeyOf({ title: 'Marco Milano', face: { badge: createElement('span', { className: 'pic' }), meta: createElement('b', null, 'Rider · Milano') } })
    expect(key).toContain('Rider · Milano')
    expect(key).toContain('"el":"span"')
  })

  it('the page fills it as the design\'s ccBand: picture 34, "kind · city", the money flag in its own tone, Archive, the talk links', () => {
    const page = read('CustomerPage.tsx')
    expect(page).toContain('badge: <CustomerPicture customer={record} px={34} />')
    expect(page).toContain("<span className=\"fw-book-bandref\">{[t(`kind.${record.kind}`), city].filter(Boolean).join(' · ')}</span>")
    // owr-s3-8c: every word of the face is worded by the page (the shell draws the band outside the book's words: "state.PART" showed)
    expect(page).toContain("{m ? <PayFlagView state={state} words={t(`state.${state}`)} tail={open ? t('page.openTail', { amount: moneyWords(m.open) }) : null} /> : null}")
    expect(page).toContain("{record.archivedAt ? <span className=\"fw-book-flag fw-book-tone-slate\">{t('page.archive')}</span> : null}")
    expect(page).toContain('lead: <TalkLinks person={contact} text="" subject="" labels={talkLabelsOf(t, record, contact)} />')
    expect(page).not.toMatch(/face: \{[\s\S]*?<(PayFlag|TalkButtons) [\s\S]*?actions: \[/)
    expect(page).not.toContain('status: m ?')
    expect(words('en')('page.openTail', { amount: '€ 950' })).toBe('€ 950 open')
    expect(words('it')('page.openTail', { amount: '950 €' })).toBe('950 € aperti')
  })
})

describe('owr-s3-8c — the re-shoot on main f82b458742 (LF2/look/S3.md)', () => {
  const read = (file: string) => readFileSync(join(HERE, file), 'utf8')

  it('the band\'s talk links are worded by the page (C-11: the shell draws the band outside the book\'s words)', () => {
    const labels = talkLabelsOf(words('en'), { name: 'Team Alfa Racing' }, { name: 'Aldo Accounts', phone: null, email: 'accounts@example.com' })
    expect(labels.wa).toBe('WhatsApp to Aldo Accounts (opens in a new tab)')
    expect(labels.mail).toBe('E-mail to Aldo Accounts')
    expect(labels.waOff).toBe('WhatsApp to Aldo Accounts (opens in a new tab): not given yet')
    expect(talkLabelsOf(words('en'), { name: 'Rita Roma' }, null).tel).toBe('Call Rita Roma')
    expect(talkLabelsOf(words('en'), { name: 'Marco Milano' }, null, true).wa).toBe('Remind Marco Milano by WhatsApp: the text is ready')
  })

  it('the band\'s letters stay small at 34; "Link an order…" keeps its frame; the window line and gap; the grids\' 13px (C-1, C-5, C-11)', () => {
    expect(read('view/parts.tsx')).toContain("size={px >= 40 ? 'lg' : 'md'}")
    const css = read('book.css')
    expect(css).toContain('.fw-book-grid .fw-book-id .nds-select select.fw-book-kind {')
    expect(css).not.toMatch(/\.fw-book-grid \.fw-book-id \.nds-select select \{/)
    expect(css).toMatch(/\.fw-book-mtitle-t small \{[^}]*font-size: var\(--nds-font-size-sm-plus\);[^}]*font-weight: var\(--nds-font-weight-medium\);/)
    expect(css).toMatch(/\.fw-book-winbody \{[^}]*gap: var\(--nds-space-14\);/)
    expect(css).toMatch(/\.fw-book-grid \.ag-cell \{[^}]*font-size: var\(--nds-font-size-base\);/)
  })
})

describe('owr-s3-8d — the re-shoot on main d5a05efe90 (owr-b-11 in)', () => {
  const css = readFileSync(join(HERE, 'book.css'), 'utf8')
  it('the windows\' choices and money strip in the design\'s measure; the kind\'s room; People two fields a line on a phone (C-1, C-6, C-14)', () => {
    expect(css).toMatch(/\.fw-book-choices \.nds-radiocard \.rc-title \{\s*font-size: 16px;\s*line-height: 1\.45;/)
    expect(css).toMatch(/\.fw-book-money-k,\s*\.fw-book-money-v \{\s*line-height: 1\.45;/)
    expect(css).toContain('padding-inline: 4px 20px;')
    expect(css).toMatch(/@media \(max-width: 820px\) \{\s*\.fw-book-cc-row\.is-c4,\s*\.fw-book-cc-row\.is-a5,\s*\.fw-book-cc-row\.is-l3 \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/)
  })
})

describe('owr-s3-8e — the chosen card wears the portal\'s teal (C-6, C-7, C-21)', () => {
  it('the chosen choice card takes --nds-primary-soft, not the DS card\'s blue wash', () => {
    const css = readFileSync(join(HERE, 'book.css'), 'utf8')
    expect(css).toMatch(/\.fw-book-choices \.nds-radiocard\.on \{\s*background: var\(--nds-primary-soft\);\s*\}/)
    expect(css).toMatch(/\.fw-book-win \.fw-book-grid2 \.nds-field \{\s*min-height: 40px;\s*\}/)
  })
})

describe('owr-s3-8f — the payment window\'s warning size and date height (C-6, C-7, C-16)', () => {
  it('the warning in the field\'s 12.5px; the date button 40 high like the note', () => {
    const css = readFileSync(join(HERE, 'book.css'), 'utf8')
    expect(css).toMatch(/\.fw-book-win \.fw-book-warn \{\s*font-size: var\(--nds-font-size-sm-plus\);\s*\}/)
    expect(css).toMatch(/\.fw-book-win \.fw-book-grid2 \.nds-datefield \.nds-listbox-btn \{\s*min-height: 40px;\s*\}/)
  })
})

// N22 (owner round 2026-12-17, session 6): the brand's Admin hides the contact details of its customers from this reader.
describe('N22 — a customer whose contact details are hidden', () => {
  const hidden: BookCustomer = { ...MARCO, detailsHidden: true, addresses: [], contacts: MARCO.contacts.map((contact) => ({ ...contact, phone: null, email: null })) }
  const history: BookChange[] = [{ id: 'h1', at: '2026-12-17T09:00:00.000Z', what: 'contact.phone', before: null, after: null, byName: 'Bianca Brand', isMoney: false }]
  const draw = (locale: 'en' | 'it', tab: CustomerTab, record: BookCustomer = hidden) => {
    const model: CustomerBodyModel = { t: words(locale), tab, record, history, free: [], prefix: '/p/BRAND-ALPHA', money: false, mayManage: true, pictures: null, words: { money: String, day: (day) => day, at: (iso) => iso, talk: () => '' } }
    const none = () => undefined
    const no = () => Promise.resolve(false)
    return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [BOOK_NS]) }, createElement(CustomerBody, { model, actions: { onLink: none, onSale: no, onDeliver: none, onPay: none, onChangePayment: none, onTakeOut: none, onAddPart: none, onPatchPart: no } })))
  }

  it('People & addresses: the name stays, phone, e-mail and addresses say "Hidden by your Admin", no add and no typing', () => {
    const html = draw('en', 'people')
    expect(html).toContain(MARCO.contacts[0]!.name!)
    expect(html.match(/Hidden by your Admin/g)!.length).toBeGreaterThanOrEqual(3)
    expect(html).not.toContain('No address yet.')
    expect(html).not.toContain(`${hidden.contacts[0]!.id}|`)
    expect(draw('it', 'people')).toContain('Nascosto dal vostro Admin')
    expect(draw('en', 'people', MARCO)).not.toContain('Hidden by your Admin')
  })

  it('Overview: the delivery and a changed contact detail say it too, never "— → —"', () => {
    const html = draw('en', 'overview')
    expect(html.match(/Hidden by your Admin/g)!.length).toBeGreaterThanOrEqual(2)
    expect(html).not.toContain('— → —')
    expect(html).not.toContain('undefined')
  })
})
