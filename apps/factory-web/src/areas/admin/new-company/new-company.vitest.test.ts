import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { ADMINISTRATOR, designScreen, DRAFT, FACTS, MADE, START, WHO } from './fixtures'
import type { CompanyStart } from './api'
import { askedOf, awayHeld, blankDraft, bodyOf, draftProblems, NS, pressProblem, standingHref, startRows, workedOut } from './model'
import { cityOf } from '../../../lib/i18n/zone-city'

// A window is drawn into the page itself here (react-dom/server has no document to put it in).
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** "New company": what the app works out, what is wrong, what goes to the server, what is said after the press, and the way back. */

const every = () => true
const ids = (rows: ReturnType<typeof startRows>) => rows.map((row) => row.id)

describe('before the press', () => {
  it('works out the code, the money, the clock, the language and the name of the site; the person’s own choice wins', () => {
    expect(workedOut(DRAFT, FACTS)).toEqual({ code: 'SB', siteName: 'Seed B, Sialkot', currency: 'EUR', timezone: 'Asia/Karachi', locale: 'en' })
    expect(workedOut({ ...DRAFT, name: 'Seed Atelier', country: 'IT' }, { ...FACTS, companyCodes: ['SA', 'SA2'] })).toMatchObject({ code: 'SA3', timezone: 'Europe/Rome', locale: 'it' })
    expect(workedOut({ ...DRAFT, code: 'mine', currency: 'PKR' }, null)).toMatchObject({ code: 'MINE', currency: 'PKR' })
    expect([cityOf('Asia/Karachi', 'it'), cityOf('Europe/Rome', 'it'), cityOf('Asia/Ho_Chi_Minh', 'en')]).toEqual(['Karachi', 'Roma', 'Ho Chi Minh'])
  })

  it('says what is wrong at its field; a tax number may come later, a wrong one never', () => {
    expect(draftProblems(DRAFT, FACTS)).toEqual({})
    expect(Object.keys(draftProblems(blankDraft(), FACTS)).sort()).toEqual(['city', 'name', 'postalCode', 'province', 'street'])
    const italy = { ...DRAFT, country: 'IT', province: 'MI', taxNumber: '' }
    expect(draftProblems({ ...italy, taxNumber: '123' }, FACTS)).toEqual({ taxNumber: 'wrong.taxIt' })
    // What the first invoice asks of its seller is asked here: a CAP of five digits and the province. Abroad neither.
    expect(draftProblems({ ...italy, postalCode: '0000' }, FACTS)).toEqual({ postalCode: 'wrong.cap' })
    expect(['', 'M', 'M1', 'mi'].map((province) => draftProblems({ ...italy, province }, FACTS).province)).toEqual(['wrong.province', 'wrong.province', 'wrong.province', undefined])
    expect(draftProblems({ ...DRAFT, invoice: '0', ddt: 'x' }, FACTS)).toEqual({ invoice: 'wrong.start', ddt: 'wrong.start' })
    expect(draftProblems({ ...DRAFT, invoice: '' }, ADMINISTRATOR), 'numbers that are not theirs are not asked').toEqual({})
    expect(draftProblems({ ...DRAFT, code: 'sa' }, FACTS)).toEqual({ code: 'wrong.codeTaken' })
  })

  it('sends only what the person chose; the server works out the rest the same way', () => {
    expect(bodyOf({ ...DRAFT, invoice: ' 12 ' }, FACTS)).toEqual({ name: 'Seed B', country: 'PK', kind: 'PLANT', street: '12 Mill Road', postalCode: '51310', city: 'Sialkot', starts: [{ kind: 'INVOICE', startValue: 12 }, { kind: 'DDT', startValue: 1 }] })
    expect(bodyOf({ ...DRAFT, code: 'sbx', currency: 'PKR', province: 'MI' }, ADMINISTRATOR)).toEqual({ name: 'Seed B', country: 'PK', kind: 'PLANT', street: '12 Mill Road', postalCode: '51310', city: 'Sialkot', code: 'SBX', currency: 'PKR' })
  })

  it('a refusal stands at its field, or says what to do', () => {
    const refusal = (code: string, kind: string, issues: { path: string; message: string }[] = []) => Object.assign(Object.create(ApiError.prototype) as ApiError, { code, kind, issues })
    expect(pressProblem(refusal('conflict', 'conflict', [{ path: 'body/code', message: 'taken' }]))).toEqual({ field: 'code', key: 'wrong.codeTaken' })
    expect(pressProblem(refusal('conflict', 'conflict'))).toEqual({ field: null, key: 'wrong.again' })
    expect(pressProblem(new Error('lost'))).toEqual({ field: null, key: 'wrong.other' })
  })
})

describe('after the press', () => {
  it('names what is missing in the order it is needed, each with the button of the new company’s own page', () => {
    const rows = startRows(START, every, MADE)
    expect(ids(rows)).toEqual(['tax', 'bank', 'mail', 'letter', 'portal', 'people'])
    expect(rows.map((row) => row.action && ('href' in row.action ? row.action.href : 'here'))).toEqual([`/w/SB/admin/companies/${START.company.id}?tab=legal`, 'here', '/w/SB/admin/connections#mail', `/w/SB/admin/privacy?company=${START.company.id}&view=notices`, `/w/SB/admin/privacy?company=${START.company.id}&view=notices`, '/w/SB/admin/users?new=worker'])
  })

  it('names what the first invoice would be refused for: a province that is missing, a CAP or a number that is wrong', () => {
    const lacking = (missing: readonly string[]) => startRows({ ...START, papers: { ...START.papers, missing: [] }, invoices: { missing: [...missing] } }, every).find((row) => row.id === 'tax')?.fields
    expect(lacking(['company/province', 'company/postalCode/WRONG', 'company/vatNumber/WRONG'].map((path) => path.replace('company/', '')))).toEqual(['province', 'postalCodeWrong', 'vatNumberWrong'])
    for (const locale of ['it', 'en'] as const) for (const word of ['province', 'postalCodeWrong', 'vatNumberWrong', 'fiscalCodeWrong']) expect(createTranslator(locale, CATALOGUE[locale][NS]!)(`missing.${word}`)).not.toContain('missing.')
  })

  it('what is there is not said; what somebody may not repair has no button; what they may not know is not there', () => {
    expect(startRows({ ...START, papers: { missing: [], may: true }, bank: { set: true, may: true }, mail: 'WORKS', letter: null, portalTerms: null, workers: null }, every)).toEqual([])
    const rows = startRows({ ...START, bank: { set: false, may: false }, papers: { missing: ['address'], may: false } }, () => false)
    expect(rows.filter((row) => ['tax', 'bank', 'mail', 'people'].includes(row.id)).every((row) => row.action === undefined)).toBe(true)
  })

  it('who can do it is named only where the person cannot do it themself; one press puts it on their Today, and takes it back', () => {
    const start = { ...START, lawNumbers: 'MISSING' as const, numbers: { missing: 18, may: false }, who: WHO }
    const rows = startRows(start, every, { ...MADE, left: ['numbers', 'places'] })
    expect(rows.filter((row) => row.who).map((row) => [row.id, row.who!.map((person) => person.name)])).toEqual([['numbers', ['Otto Demo']], ['places', ['Otto Demo', 'Wanda Esempio']]])
    expect(rows.filter((row) => row.action && row.who)).toEqual([])
    const { model } = designScreen.cases.find((entry) => entry.id === 'ready-asked')!
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(designScreen.view as never, { model }))).replace(/<!-- -->/g, '')
    for (const words of ['It is on Otto Demo’s Today', 'Take it back', 'Otto Demo or Wanda Esempio can do this', 'Put it on Otto Demo’s Today']) expect(html, words).toContain(words)
  })

  it('"nothing is missing" is only said of what the person may see; a mail in test, the signed paper and the reason for names are named', () => {
    const whole = { ...START, papers: { missing: [], may: true }, bank: { set: true, may: true }, mail: 'WORKS' as const, letter: null, portalTerms: null, workers: 3 }
    expect(startRows(whole, every)).toEqual([])
    const rows = startRows({ ...whole, mail: 'TEST', dataPaper: { set: false, may: true }, basis: { sites: ['Seed plant B1', 'Seed plant B2'], may: false } }, every)
    expect(rows.map((row) => [row.id, row.detail])).toEqual([['mail', 'row.mail.test'], ['dataPaper', 'row.dataPaper.missing'], ['basis', 'row.basis.missing']])
    const draw = (unseen: CompanyStart['unseen']) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(designScreen.view as never, { model: { ready: { open: true, made: MADE, start: { ...whole, unseen }, rows: startRows(whole, every), failed: false, undoing: false, problem: null } } }))).replace(/<!-- -->/g, '')
    expect(draw([])).toContain('Nothing is missing.')
    expect(draw(['bank', 'mail'])).toContain('You may not see 2 more things: the bank account and its e-mail. Ask the Owner.')
    expect(draw(['bank', 'mail'])).not.toContain('Nothing is missing.<')
  })

  it('what stands on somebody’s Today already is found again by its words, in either language; a done one is not', () => {
    const titles = LOCALES.map((locale) => createTranslator(locale, CATALOGUE[locale][NS] ?? {}))
    const task = (id: string, title: string, status = 'OPEN') => ({ id, title, status })
    const found = askedOf([task('1', titles[0]!('task.numbers', { company: 'Seed B' })), task('2', titles[1]!('task.places', { company: 'Seed B' })), task('3', titles[1]!('task.looks', { company: 'Seed B' }), 'DONE'), task('4', 'Seed B: something of their own')], 'Seed B', titles)
    expect([...found].map(([row, { id }]) => [row, id])).toEqual([['numbers', '1'], ['places', '2']])
  })

  it('the Administrator reads who makes the numbers; in Italy the data of the first invoice are named', () => {
    const start = { ...START, lawNumbers: 'MISSING' as const, numbers: { missing: 18, may: false } }
    expect(startRows(start, every, { ...MADE, left: ['numbers', 'places'] }).slice(0, 2)).toEqual([{ id: 'numbers', state: 'warn', detail: 'row.numbers.notYours' }, { id: 'places', state: 'warn', detail: 'row.places.notYours' }])
    // The other papers make their own numbers with the first one: once those of the law are there, nothing is missing.
    expect(startRows({ ...start, lawNumbers: 'THERE' as const }, every, { ...MADE, left: ['numbers'] }).map((row) => row.id)).not.toContain('numbers')
    expect(startRows({ ...START, lawNumbers: 'MISSING' as const, numbers: { missing: 2, may: true } }, every)[0]).toMatchObject({ id: 'numbers', detail: 'row.numbers.missing', action: { key: 'act.fillIn' } })
    // Closed by a person: said so, and the way leads to the numbers, never to a press that makes none.
    expect(startRows({ ...START, lawNumbers: 'CLOSED', numbers: { missing: 0, may: true } }, every)[0]).toMatchObject({ id: 'numbers', detail: 'row.numbers.closed', action: { key: 'act.look', href: expect.stringMatching(/\/admin\/documents\?view=numbers$/) } })
    const italian = startRows({ ...START, papers: { missing: [], may: true }, invoices: { missing: ['pec', 'regimeFiscale'] } }, every)[0]
    expect(italian).toMatchObject({ id: 'tax', detail: 'row.tax.invoices', fields: ['regimeFiscale', 'pec'] })
  })
})

describe('the way back', () => {
  it('is held with why: no right, the last company, something still stands', () => {
    const start = (putAway: Partial<typeof START.putAway>) => ({ ...START, putAway: { ...START.putAway, ...putAway } })
    expect(awayHeld(START)).toBeNull()
    expect(awayHeld(start({ may: false }))).toBe('right')
    expect(awayHeld(start({ last: true }))).toBe('last')
    expect(awayHeld(start({ standing: [{ what: 'orders', count: 1, names: [] }] }))).toBe('standing')
    expect([standingHref('orders', 'SB', every), standingHref('orders', 'SB', () => false)]).toEqual(['/w/SB/sales/orders', null])
  })
})

describe('the windows in both languages', () => {
  it('every case is drawn with words, never a key', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, CATALOGUE[locale][NS] ?? {})
      for (const { id, model } of designScreen.cases) {
        const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words']) }, createElement(designScreen.view as never, { model })))
        expect(html, id).toContain('role="dialog"')
        expect(html, `${locale} ${id}`).not.toMatch(/>(?:field|kind|makes|own|wrong|ready|made|row|missing|act|away|standing|bank)\.[a-zA-Z._]+</)
      }
      expect(t('makes.sitePLANT_with', { count: 6 })).toContain('6')
    }
  })
})
