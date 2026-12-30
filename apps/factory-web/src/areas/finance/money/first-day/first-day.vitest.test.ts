import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FROM_BEFORE_LIMITS } from '@nexus/factory-domain/payments/from-before/rules'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { itemLabel } from '../../_shared/model'
import { designScreen, LIST, ROWS } from './demo/fixtures'
import { backAgain, emptyRow, isEmpty, namesLike, pasted, readRow, sumsOf, WHY, whyKey, withRoom } from './model'

const TODAY = '2026-10-29'
const line = (over: Record<string, string>) => ({ ...emptyRow(), who: 'Demo Racing', number: '1', day: '1/9/2026', amount: '10', ...over })

describe('what was open on the first day: the lines', () => {
  it('there is always a free one, and three at the start', () => {
    expect(withRoom([]).map(isEmpty)).toEqual([true, true, true])
    expect(withRoom([line({}), line({}), line({})])).toHaveLength(4)
    expect(withRoom(Array.from({ length: FROM_BEFORE_LIMITS.rows }, () => line({})))).toHaveLength(FROM_BEFORE_LIMITS.rows)
  })

  it('are read as people write them: a known name by either of its names, days and amounts of Italy', () => {
    expect(readRow(line({ who: ' demo  racing s.r.l. ', day: '3/12/25', due: '03.01.2026', amount: '€ 1.250,50' }), LIST, TODAY)).toMatchObject({ problem: null, isNew: false, ask: { partyId: LIST.known[0]!.id, day: '2025-12-03', due: '2026-01-03', amount: 125_050 } })
    expect(readRow(line({ who: 'Demo Nuova' }), LIST, TODAY)).toMatchObject({ isNew: true, ask: { name: 'Demo Nuova' } })
    for (const [over, cell, code] of [[{ who: '' }, 'who', 'who'], [{ number: ' ' }, 'number', 'number'], [{ day: '' }, 'day', 'day'], [{ day: '31/2/2026' }, 'day', 'dayNone'], [{ day: '1/1/2027' }, 'day', 'dayLater'], [{ due: 'presto' }, 'due', 'due'], [{ amount: '0' }, 'amount', 'amount'], [{ amount: '-3' }, 'amount', 'amount']] as const)
      expect(readRow(line(over), LIST, TODAY)).toMatchObject({ problem: { cell, code }, ask: null })
  })

  it('three digits after a dot are thousands: a sheet without cents writes them so', () => {
    for (const [amount, cents] of [['€ 2.440', 244_000], ['2.440', 244_000], ['12.440.000', 1_244_000_000], ['2.440,50', 244_050], ['2440.50', 244_050], ['EUR 980', 98_000]] as const) expect(readRow(line({ amount }), LIST, TODAY).ask?.amount, amount).toBe(cents)
    for (const amount of ['2.44.0', '2.4400', '0,00', '-5']) expect(readRow(line({ amount }), LIST, TODAY).problem?.code, amount).toBe('amount')
  })

  it('the sum is in the company’s money, or in the one that is written; it is said when it could be another', () => {
    const us = 'Demo Motorcycle Outfitters Inc.'
    for (const [who, amount, currency, said] of [
      ['Demo Racing', '1.000,00', 'EUR', null], ['Demo Racing', '1.000,00 EUR', 'EUR', null], ['Demo Racing', '€ 1.000', 'EUR', null], ['Demo Racing', '1.000,00 usd', 'USD', 'USD'], ['Demo Racing', '£ 1,000.00', 'GBP', 'GBP'],
      // Kept in dollars, and nothing is written: euro, and the line says so.
      [us, '1.000,00', 'EUR', 'EUR'], [us, '1.000,00 EUR', 'EUR', 'EUR'], [us, '$ 1,000.00', 'USD', 'USD'],
    ] as const) expect(readRow(line({ who, amount }), LIST, TODAY), `${who} ${amount}`).toMatchObject({ ask: { amount: 100_000, currency }, sayCurrency: said })
    // Letters that are no money we know: no sum, and never one in euro.
    for (const amount of ['1.000,00 XXX', '1.000,00 JPY', 'circa 1.000']) expect(readRow(line({ amount }), LIST, TODAY).problem?.code, amount).toBe('amount')
  })

  it('lines that were written and undone come back before what is typed now, once', () => {
    const [one, two, now] = [line({ number: 'A-1' }), line({ number: 'A-2' }), line({ number: 'B-1' })]
    expect(backAgain([two, now, emptyRow()], [{ ...one, said: 'OTHER' }, two]).map((row) => [row.number, row.said])).toEqual([['A-1', null], ['A-2', null], ['B-1', null]])
  })

  it('cells of a sheet go in where the person is; one word is left to the browser', () => {
    const rows = withRoom([line({ number: 'mine' })])
    expect(pasted(rows, rows[1]!.key, 'Demo Racing')).toBeNull()
    expect(pasted(rows, rows[1]!.key, 'Demo Racing\n')).toBeNull()
    const next = pasted(rows, rows[1]!.key, 'Cliente\tNumero\tData\tScadenza\tImporto\nDemo Uno\tA-1\t01/09/2026\t\t1.000,00\nDemo Due\tA-2\t02/09/2026\t02/10/2026\t20,50\n')!
    expect(next.map((row) => row.number)).toEqual(['mine', 'A-1', 'A-2', ''])
    expect(next.slice(1, 3).map((row) => readRow(row, LIST, TODAY).ask?.amount)).toEqual([100_000, 2_050])
  })

  it('helps with a name: those that begin with it first, none when it is one already', () => {
    expect(namesLike(LIST.known, 'riders').map((one) => one.name)).toEqual(['Demo Riders GmbH'])
    expect(namesLike(LIST.known, 'demo r').map((one) => one.name)).toEqual(['Demo Racing S.r.l.', 'Demo Riders GmbH'])
    expect(namesLike(LIST.known, 'Demo Racing')).toEqual([])
  })

  it('what is still open is summed by currency; an old invoice has its own name where money is placed', () => {
    expect(sumsOf(LIST.items)).toEqual([{ currency: 'EUR', amount: 411_000 }])
    expect(sumsOf([{ currency: 'EUR' }])).toEqual([])
    expect(itemLabel({ target: 'DEPOSIT_REQUEST', number: '2026/118', orderNumber: null })).toEqual({ key: 'item.before', params: { number: '2026/118' } })
  })
})

describe('what was open on the first day: the page', () => {
  const draw = (id: string, locale: 'en' | 'it' = 'it'): string => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['finance-first-day', 'finance', 'shell']) }, createElement(designScreen.view, { model: designScreen.cases.find((entry) => entry.id === id)!.model })))

  it('every refusal has its words in both languages', () => {
    for (const locale of ['it', 'en'] as const) {
      const say = createTranslator(locale, messagesFor(locale, ['finance-first-day'])['finance-first-day'] ?? {})
      for (const code of [...WHY, null, 'SOMETHING']) expect(say(whyKey(code)), `${locale} ${code}`).not.toMatch(/^why\./)
    }
  })

  it('says who is new, what each line needs, and never a key instead of words', () => {
    expect(draw('typed')).toContain('Metti 3 fatture')
    expect(draw('typed')).toMatch(/Viene scritta come [^<]*1\.?000,00[^<]*\(USD\)\./)
    expect(draw('typed')).toContain('Il cliente nuovo viene aggiunto')
    expect(draw('wrong')).toContain('Scrivi quanto è ancora aperto')
    for (const { id } of designScreen.cases) for (const locale of ['it', 'en'] as const) expect(draw(id, locale), id).not.toMatch(/>(why|back|side|cell|said|problem|new|after|write|none)\.[A-Za-z]/)
  })

  it('has its own name and the way back to its list; one that is paid keeps its sum', () => {
    const page = draw('typed')
    expect(page).toContain('<h2>Cosa era aperto il primo giorno</h2>')
    expect(page).toMatch(/href="\/w\/SCA\/finance\/payments"[^>]*>.*?Torna ad Arrivati/)
    expect(page).toContain('980,50')
  })

  it('who only looks has nothing to press; without the right to amounts none is there', () => {
    const page = draw('read-only')
    expect(page).not.toMatch(/Togli|Metti|Ancora aperto/)
    expect(page).not.toMatch(/\d,\d\d/)
    expect(ROWS).toHaveLength(4)
  })
})
