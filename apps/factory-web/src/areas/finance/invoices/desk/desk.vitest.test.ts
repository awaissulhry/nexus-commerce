import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { HELD_REASONS } from '../../receivables/api'
import { lookBefore, type Asked, type Press } from './api'
import { designScreen, LOOK, PRESS, UNSENT, WORK } from './demo/fixtures'
import { answerOf, beforeOf, deskAddressOf, goesToTaxOffice, groupsOf, hardHolds, heldByLink, linkStopped, mayTick, picksOf, pressProblemOf, rowOf, saidOf, saidOfTaxOffice, tabShown, waitingCount, warningsOf, type Row } from './model'
import { warningWordsIn } from '../../../../lib/window-shell/override'

/** Finance › Invoices: what waits and in which order, what may be picked and what it becomes, what a press answers, and every state drawn in both languages. */
const drawn = (id: string, locale: (typeof LOCALES)[number] = 'en'): string => {
  const item = designScreen.cases.find((entry) => entry.id === id)!
  const View = designScreen.view as unknown as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: item.model })))
}
const rows = (presses: readonly Press[] = []): Row[] => groupsOf(WORK, presses).flatMap((group) => [...group.rows])
const kinds = (presses: readonly Press[] = []) => groupsOf(WORK, presses).map((group) => group.kind)
const EMPTY = { ...WORK, goods: { count: 0, rows: [] }, refused: { count: 0, rows: [] }, notSent: { count: 0, rows: [] }, said: { count: 0, rows: [] }, late: { count: 0, rows: [] }, drafts: { count: 0, rows: [] } }

describe('what waits', () => {
  it('goods first, then a no of the tax office, "I paid", late ones, drafts; an empty group is not there', () => {
    expect(kinds()).toEqual(['goods', 'vat', 'refused', 'said', 'late', 'draft'])
    expect(groupsOf({ ...WORK, refused: { count: 0, rows: [] }, late: null }, []).map((group) => group.kind)).toEqual(['goods', 'vat', 'said', 'draft'])
  })
  it('a press on its way stands on top and waits for nobody; a mail that did not go waits', () => {
    expect(kinds([PRESS, UNSENT]).slice(0, 2)).toEqual(['press', 'unsent'])
    expect(waitingCount(groupsOf(WORK, [PRESS]))).toBe(waitingCount(groupsOf(WORK, [])))
    expect(waitingCount(groupsOf(WORK, [UNSENT]))).toBe(waitingCount(groupsOf(WORK, [])) + 1)
  })
  it('the page opens with what waits, with who has not paid when nothing does, and always where an address says', () => {
    const at = (query: string) => deskAddressOf(new URLSearchParams(query))
    expect(tabShown(at(''), WORK, groupsOf(WORK, []))).toBe('todo')
    expect(tabShown(at(''), EMPTY, [])).toBe('unpaid')
    expect(tabShown(at(''), null, [])).toBe('todo')
    expect(tabShown(at('tab=paid'), EMPTY, [])).toBe('paid')
    expect(rowOf(groupsOf(WORK, []), 'gone')).toBeNull()
  })
})

describe('picking several', () => {
  const can = { issueInvoices: true, manageInvoices: true, remind: true }
  it('goods with a price, and a late one whose mail is ready; never a draft, a no, or goods without a price', () => {
    const may = rows().filter((row) => mayTick(row, can))
    expect(may.map((row) => row.kind)).toEqual(['goods', 'goods', 'late'])
    expect(may.some((row) => row.kind === 'goods' && row.row.noPrice)).toBe(false)
    expect(rows().filter((row) => mayTick(row, { issueInvoices: false, manageInvoices: true, remind: false }))).toEqual([])
  })
  it('become one invoice for each customer and one press for each reminder', () => {
    const [first] = WORK.goods!.rows
    const twice: Row[] = [...rows(), { kind: 'goods', key: 'again', row: { ...first!, key: 'again', ddtId: 'another' } }]
    const picks = picksOf(twice.filter((row) => mayTick(row, can)))
    expect(picks.invoices).toHaveLength(2)
    expect(picks.invoices[0]!.ddtIds).toEqual([first!.ddtId, 'another'])
    // The sum the rows showed goes with it; who sees no sums sends none.
    expect(picks.invoices[0]!.seen).toEqual({ goods: first!.amount! * 2 })
    const blind = picksOf([{ kind: 'goods', key: 'b', row: { ...first!, amount: undefined } }])
    expect(blind.invoices[0]).not.toHaveProperty('seen')
    expect(picks.reminders).toHaveLength(1)
  })
  it('the question before the press names the goods alone: the sum that was seen goes with the press only', async () => {
    const first = rows().flatMap((row) => (row.kind === 'goods' && row.row.ddtId ? [row] : []))[0]!
    const { invoices } = picksOf([first])
    expect(invoices[0]).toHaveProperty('seen')
    const post = vi.fn(() => Promise.resolve({}))
    await lookBefore({ post } as never, invoices[0]!)
    expect(post).toHaveBeenCalledWith('/invoicing/presses/check', expect.objectContaining({ body: { ddtIds: [first.row.ddtId] } }))
  })
})

describe('the tax office and the press', () => {
  it('nobody touched the tick: it follows the link as it is now, and the press leaves the word to the server', () => {
    const before = beforeOf(LOOK)
    expect(before.taxOffice).toBeNull()
    for (const [way, goes] of [['linked', true], ['practice', true], ['accountant', false], ['none', false], ['paused', false], ['several', false], [null, false]] as const) expect(goesToTaxOffice({ taxOffice: way }, before), String(way)).toBe(goes)
    expect(saidOfTaxOffice(before)).toEqual({})
    expect(saidOfTaxOffice({ taxOffice: false })).toEqual({ taxOffice: false })
    expect(goesToTaxOffice({ taxOffice: 'linked' }, { taxOffice: false })).toBe(false)
  })
  it('a link that is paused, or two of them, is no "not linked": both languages say it, and only a person sends to the customer only', () => {
    expect([linkStopped({ taxOffice: 'paused' }), linkStopped({ taxOffice: 'several' }), linkStopped({ taxOffice: 'none' }), linkStopped({ taxOffice: 'linked' })]).toEqual(['paused', 'several', null, null])
    for (const code of ['LINK_PAUSED', 'LINK_SEVERAL']) {
      const problem = { code, path: `press/${code}`, message: '' }
      expect(heldByLink([problem])).toBe(true)
      expect(pressProblemOf(problem)).toEqual({ from: 'finance-desk', key: `why.${code}` })
      for (const locale of LOCALES) expect(createTranslator(locale, messagesFor(locale, ['finance-desk'])['finance-desk']!)(`why.${code}`)).toMatch(locale === 'it' ? /solo al cliente/ : /to the customer only/)
    }
    expect(heldByLink([{ code: 'CHANGED', path: 'press/CHANGED', message: '' }])).toBe(false)
    expect(drawn('link-paused')).toContain('The link to the tax office is paused')
    expect(drawn('link-paused')).toContain('To the customer only')
    // Money no invoice takes: one press for who records payments, whom to ask for the others.
    expect(drawn('free')).toContain('Free this money')
    expect(drawn('free', 'it')).toContain('Libera questo denaro')
    expect(drawn('free-ask')).not.toContain('>Free this money<')
    expect(drawn('free-ask')).toContain('Somebody who records payments can free it')
    expect(drawn('link-paused')).not.toContain('Your bookkeeper sends')
    expect(drawn('several-paused')).toContain('Send these to the customer only')
    expect(drawn('some-refused')).not.toContain('Send these to the customer only')
  })
})

describe('before and after the press', () => {
  it('"I paid" may be passed with a reason, a recorded stop may not: it is lifted; every hold has its words', () => {
    const held = (code: string) => ({ code, words: '' }) as Parameters<typeof hardHolds>[0][number]
    expect(hardHolds([held('SAID_PAID'), held('UNPLACED_PAYMENT')])).toEqual([])
    expect(hardHolds([held('SAID_PAID'), held('STOP_DISPUTE'), held('CHANGED')]).map((entry) => entry.code)).toEqual(['STOP_DISPUTE', 'CHANGED'])
    for (const locale of LOCALES) for (const code of HELD_REASONS) expect(createTranslator(locale, messagesFor(locale, ['finance-desk'])['finance-desk']!)(`late.why.${code}`), code).not.toContain('late.why')
  })

  it('the mail is ticked when there is somebody to write to, the tax office only with a connection', () => {
    expect(beforeOf(LOOK)).toMatchObject({ mail: true, taxOffice: null, contactId: LOOK.mail.contacts[0]!.id })
    expect(beforeOf({ ...LOOK, taxOffice: 'none', mail: { contacts: [], problem: 'NO_CONTACT' } })).toMatchObject({ mail: false, taxOffice: null, contactId: null })
  })
  it('a warning may be passed with a reason; a stop beside it is a stop', () => {
    const warning = { code: 'PARTY_BLOCKED', path: 'override/PARTY_BLOCKED', message: 'blocked' }
    expect(warningsOf([warning])).toEqual([{ code: 'PARTY_BLOCKED', words: 'blocked' }])
    // Both languages, when the server has them: the window says the reader's own.
    const said = { en: 'blocked', it: 'bloccato' }
    expect(warningsOf([{ ...warning, said }])).toEqual([{ code: 'PARTY_BLOCKED', words: 'blocked', said }])
    expect(warningWordsIn(warningsOf([{ ...warning, said }])![0]!, 'it')).toBe('bloccato')
    expect(warningsOf([warning, { code: 'LINE', path: 'lines/0', message: 'x' }])).toBeNull()
    expect(warningsOf([])).toBeNull()
  })
  it('what goes is said with its number and where it goes; what does not go says why in the page\'s words', () => {
    const asked: Asked = { waitSeconds: 10, results: [{ index: 0, press: PRESS, problems: [] }, { index: 1, press: null, problems: [{ code: 'PRESSED_ALREADY', path: 'press/PRESSED_ALREADY', message: '' }] }] }
    const { going, refused } = answerOf(asked)
    expect(saidOf(going)).toEqual({ key: 'done.invoiceMail', params: { number: PRESS.number, customer: PRESS.party.name } })
    expect(saidOf([{ ...PRESS, taxOffice: { state: null, problem: null } }]).key).toBe('done.invoiceBoth')
    const customersOnly = { ...PRESS, taxOffice: { state: 'NOT_ASKED' as const, problem: null } }
    const both = { ...PRESS, taxOffice: { state: null, problem: null } }
    expect(saidOf([customersOnly, customersOnly])).toEqual({ key: 'done.invoicesCustomers', params: { count: 2, there: 0 } })
    expect(saidOf([both, both, both]).key).toBe('done.invoicesBoth')
    expect(saidOf([both, customersOnly, both])).toEqual({ key: 'done.invoicesSome', params: { count: 3, there: 2 } })
    expect(pressProblemOf(refused[0]!.problems[0]!)).toEqual({ from: 'finance-desk', key: 'why.PRESSED_ALREADY' })
    expect(pressProblemOf({ code: 'BUYER', path: 'party', message: '' })).toEqual({ from: 'finance', key: 'check.BUYER' })
    expect(pressProblemOf({ code: 'version', path: 'body/version', message: '' }).key).toBe('why.VERSION')
    // What holds a reminder is said in the words of its own side; one row that broke says so, the others went.
    expect(pressProblemOf({ code: 'HOLD_SAID_PAID', path: 'override/HOLD_SAID_PAID', message: '' })).toEqual({ from: 'finance-desk', key: 'late.why.SAID_PAID' })
    expect(pressProblemOf({ code: 'INTERNAL_ERROR', path: '', message: '' })).toEqual({ from: 'finance-desk', key: 'why.INTERNAL_ERROR' })
  })
})

describe('the page', () => {
  it('draws every state in both languages with no key and no permission name on it', () => {
    for (const { id } of designScreen.cases)
      for (const locale of LOCALES) {
        const html = drawn(id, locale).replace(/\b[\w-]+\.(?:pdf|com)\b/g, '')
        expect(html.length, id).toBeGreaterThan(500)
        expect(html.match(/\b(?:side|goods|notSent|late|said|unsent|owing|group|bar|tick|until|find|mail|tax|go|held|why|numbers|remind)\.[a-z]\w+(?:\.\w+)?\b/)?.[0] ?? null, `${id} (${locale})`).toBeNull()
        expect(html, `${id} (${locale})`).not.toMatch(/\{\w+|plural/)
        expect(html, `${id} (${locale})`).not.toMatch(/\b(?:invoices|receivables|payments|money)\.(?:view|manage|issue|price|record)\b/)
      }
  })
  it('an invoice that is not at the tax office: why, its day and one press; without a connection the file and "It is sent"', () => {
    const linked = drawn('not-at-tax-office')
    expect(linked).toContain('Not at the tax office yet · 2')
    expect(linked).toContain('The tax office did not get it')
    expect(linked).toContain('Send it now')
    expect(linked).toContain('Nobody sent it to the tax office')
    const byHand = drawn('for-the-bookkeeper')
    expect(byHand).toContain('Your bookkeeper sends it to the tax office')
    expect(byHand).toContain('It is sent')
    expect(byHand).not.toContain('Send it now')
  })

  it('a late invoice asks for its late part, says what is not due yet; while reminders are off, that it goes only by hand', () => {
    const page = drawn('late')
    expect(page).toMatch(/€\s350\.00 late/)
    expect(page).toMatch(/€\s700\.00 more is not due yet/)
    expect(page).not.toContain('This one goes only because you send it')
    expect(drawn('late-none')).toContain('This one goes only because you send it')
  })

  it('says before the press that the number is final, and names no tax office that is not there', () => {
    expect(drawn('todo')).toContain('only a credit note repairs it')
    expect(drawn('no-link')).toContain('No connection to the tax office')
    expect(drawn('no-link')).not.toContain('the e-invoice file</span>')
    expect(drawn('abroad')).not.toMatch(/Tax office|tax office<\/b>/)
  })
  it('without a mailbox: said before the press, and after it the link, the download and WhatsApp', () => {
    expect(drawn('no-mailbox')).toContain('No mailbox is connected yet')
    for (const words of ['Copy the link', 'Download', 'WhatsApp', 'not sent']) expect(drawn('not-sent'), words).toContain(words)
  })
  it('who makes no invoices sees who does, and no button', () => {
    const html = drawn('todo-sales')
    expect(html).toContain('Finance makes this invoice')
    expect(html).not.toContain('Invoice and send')
  })
  it('its words are the same keys in both languages', () => {
    const paths = (node: unknown, at = ''): string[] => (typeof node === 'string' ? [at] : Object.entries(node as Record<string, unknown>).flatMap(([key, value]) => paths(value, at ? `${at}.${key}` : key)))
    const [en, it] = (['en', 'it'] as const).map((locale) => paths(messagesFor(locale, ['finance-desk'])['finance-desk']).sort())
    expect(en).toEqual(it)
    const t = createTranslator('it', messagesFor('it', ['finance-desk'])['finance-desk']!)
    expect(t('undo.done', { count: 2, numbers: 'A, B' })).toContain('A, B')
  })
})
