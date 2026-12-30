import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { FileRow } from './api'
import { answered, asksOurs, cameNow, comesIn, countOf, hereAlready, inBooks, joined, newOnes, notices, oursSaid, oursWaits, PART, partsOfFiles, staysOut, wentBack, WHY_STAYS, whyWords } from './model'
import { FilesWindow, type FilesState } from './view/FilesWindow'

// A window draws itself over the page only in a browser: here its name, its body and its button stand in the page.
vi.mock('../../../../lib/window-shell/view/WindowShell', () => ({
  WindowShell: ({ title, act, children }: { title: string; act?: { words: string; held?: string | null } | null; children: unknown }) => createElement('section', null, title, children as never, act ? createElement('button', null, act.words, ' | ', act.held ?? 'goes') : ' | no press'),
}))

const nothing = () => undefined
const invoice = (number: string, over: Partial<FileRow['invoices'][number]> = {}): FileRow['invoices'][number] => ({ id: null, number, day: '2026-12-03', kind: 'INVOICE', amount: 122_000, currency: 'EUR', dueDate: null, ...over })
const row = (key: string, over: Partial<FileRow> = {}): FileRow => ({ key, name: `${key}.xml`, zip: null, state: 'READY', why: null, who: null, sender: { name: 'Conceria Demo S.r.l.', taxNumber: 'IT00000000001' }, known: null, invoices: [invoice(key)], ...over })
const state = (over: Partial<FilesState> = {}): FilesState => ({ phase: 'seen', noLink: false, rows: [], removed: [], ours: {}, reading: null, day: '2026-12-29', lock: null, who: [], problem: null, ...over })
const draw = (model: FilesState, locale: 'en' | 'it' = 'it'): string =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['finance-money', 'finance']) }, createElement(FilesWindow, { model, today: '2026-12-29', onFiles: nothing, onMore: nothing, onOut: nothing, onOurs: nothing, onDay: nothing, onReason: nothing, onTake: nothing, onClose: nothing }) as ReactElement)).replace(/<!-- -->/g, '').replace(/&#x27;/g, "'")

describe('suppliers’ invoices from their files: what the window knows', () => {
  it('sends the files in parts: never too many or too much at once, a large one alone, in their order', () => {
    const file = (name: string, size: number) => ({ name, size })
    expect(partsOfFiles([file('a', 10), file('b', 10)])).toHaveLength(1)
    expect(partsOfFiles([file('a', 10), file('month.zip', PART.bytes + 1), file('b', 10)]).map((part) => part.map((one) => one.name))).toEqual([['a'], ['month.zip'], ['b']])
    expect(partsOfFiles(Array.from({ length: PART.files + 1 }, (_, index) => file(`${index}`, 1))).map((part) => part.length)).toEqual([PART.files, 1])
  })

  it('counts what comes in, what is here, the papers of the tax office and the new suppliers, each once', () => {
    const rows = [
      row('A-1'),
      row('A-2', { invoices: [invoice('A-2'), invoice('A-3', { id: 'here' })] }),
      row('B-1', { state: 'NEW', sender: { name: 'Bottoni Demo', taxNumber: 'IT00000000002' } }),
      row('B-2', { state: 'NEW', sender: { name: 'Bottoni Demo', taxNumber: 'IT00000000002' } }),
      row('H-1', { state: 'HERE', invoices: [invoice('H-1', { id: 'x' })] }),
      row('mt', { state: 'NOTICE', why: 'NOTICE', sender: null, invoices: [] }),
      row('pdf', { state: 'NO', why: 'PDF', sender: null, invoices: [] }),
    ]
    expect([comesIn(rows).length, countOf(rows), hereAlready(rows), notices(rows), staysOut(rows).length, newOnes(rows)]).toEqual([4, 4, 2, 1, 1, ['Bottoni Demo']])
    // The same file twice stands there once.
    expect(joined(rows, [row('A-1'), row('C-1')]).map((one) => one.key)).toEqual([...rows.map((one) => one.key), 'C-1'])
  })

  it('knows what THIS press brought in: for the Undo, and never less because a file was sent twice', () => {
    const before = [row('A-1'), row('A-2'), row('A-0', { state: 'IN', invoices: [invoice('A-0', { id: 'i0' })] })]
    const first = answered(before, [row('A-1', { state: 'IN', invoices: [invoice('A-1', { id: 'i1' })] })])
    const second = answered(first, [row('A-1', { state: 'HERE', invoices: [invoice('A-1', { id: 'i1' })] }), row('A-2', { state: 'NO', why: 'SOFT_LOCKED' })])
    expect(second.map((one) => one.state)).toEqual(['IN', 'NO', 'IN'])
    expect(cameNow(before, second)).toEqual(['i1'])
    expect(inBooks([row('a', { state: 'IN' }), row('b', { state: 'HERE' }), row('c', { state: 'NO' }), row('d')])).toEqual(['a.xml', 'b.xml'])
    // Taken back: the file that lay there before, and the one of which an invoice stays, are not gone.
    const three = [row('a', { state: 'IN', invoices: [invoice('A-1')] }), row('b', { state: 'IN', invoices: [invoice('B-1')] }), row('c', { state: 'IN', invoices: [invoice('C-1')] }), row('d', { state: 'HERE' })]
    expect([wentBack(three, new Set(['c.xml']), ['B-1']), wentBack(three, new Set(), [])]).toEqual([['a.xml'], ['a.xml', 'b.xml', 'c.xml']])
  })

  it('has words for every reason, in both languages, and never a code on the screen', () => {
    for (const locale of ['it', 'en'] as const) {
      const say = createTranslator(locale, messagesFor(locale, ['finance-money'])['finance-money'] ?? {})
      for (const why of [...WHY_STAYS, 'SOMETHING_NEW']) {
        const { key, params } = whyWords({ why, who: 'Demo', sender: { name: 'Demo', taxNumber: null } }, [])
        expect(say(key, params), `${locale} ${why}`).not.toMatch(/file\.why|[{}]|[A-Z]{3,}_/)
      }
    }
    expect(whyWords({ why: 'NEW_NOT_YOU', who: null, sender: { name: 'Demo', taxNumber: null } }, ['Ada Demo'])).toEqual({ key: 'file.why.NEW_NOT_YOU', params: { name: 'Demo', names: 'Ada Demo' } })
  })
})

describe('suppliers’ invoices from their files: the window', () => {
  it('says what comes in, with its sum and its new supplier, what stays out and why, and has one press', () => {
    const html = draw(
      state({
        rows: [
          row('A-1'),
          row('B-1', { state: 'NEW', sender: { name: 'Bottoni Demo', taxNumber: 'IT00000000002' } }),
          row('C-1', { state: 'NEW', sender: { name: 'Demo Moda', taxNumber: 'IT00000000003' }, known: { id: 'p', name: 'Demo Moda' } }),
          row('scan', { name: 'scansione.pdf', zip: 'dicembre.zip', state: 'NO', why: 'PDF', sender: null, invoices: [] }),
          row('H-1', { state: 'HERE', invoices: [invoice('H-1', { id: 'x' })] }),
        ],
      }),
    )
    for (const text of ['Entrano · 3', 'Conceria Demo S.r.l.', 'fattura A-1 del', '1220,00', 'fornitore nuovo', 'Demo Moda: diventa anche fornitore', 'I 2 fornitori nuovi vengono aggiunti con lo stesso clic.', 'Resta fuori · 1', 'scansione.pdf', 'È un PDF. Qui serve il suo file .xml o .p7m.', 'dicembre.zip', '1 fattura è già qui', 'Arrivate il', 'Prendi 3 fatture | goes']) expect(html, text).toContain(text)
  })

  it('asks once for a sender who may be a supplier of ours without a tax number: yes stands there already when the file names our order', () => {
    const sender = { name: 'TESSUTI DEMO S.R.L.', taxNumber: 'IT00000000004' }
    const maybe = { id: 'ours', code: 'TESSUTI-DEMO', name: 'Tessuti Demo', by: 'ORDER' as const, order: 'PO-2026-00007', sure: true, may: true }
    const rows = [row('A-1'), row('T-1', { state: 'NEW', sender, maybe }), row('T-2', { state: 'NEW', sender, maybe })]
    expect(rows.map((one) => asksOurs(rows, one))).toEqual([false, true, false])
    expect([oursSaid(rows, {}), newOnes(rows), oursWaits(rows, {})]).toEqual([[{ key: 'T-1', partyId: 'ours' }], [], false])
    const no = { IT00000000004: 'NO' } as const
    expect([oursSaid(rows, no), newOnes(rows, no)]).toEqual([[{ key: 'T-1', partyId: null }], ['TESSUTI DEMO S.R.L.']])
    // The first file taken out of the press: the question stands on the next one.
    expect(oursSaid([rows[0]!, rows[2]!], {})).toEqual([{ key: 'T-2', partyId: 'ours' }])

    const yes = draw(state({ rows }))
    for (const text of ['È il nostro “Tessuti Demo”?', 'Nel file c’è il nostro ordine PO-2026-00007.', 'Sì, è lui', 'No, è un altro', 'La partita IVA IT00000000004 viene scritta lì.']) expect(yes).toContain(text)
    expect(yes.split('È il nostro “Tessuti Demo”?</b>')).toHaveLength(2)
    expect(yes).not.toContain('fornitore nuovo')
    expect(yes).toContain('| goes')
    expect(draw(state({ rows, ours: no }))).toContain('Viene aggiunto un fornitore nuovo.')
  })

  it('a supplier of every company: who may not change them reads who says yes, and only no can be pressed', () => {
    const sender = { name: 'TESSUTI DEMO S.R.L.', taxNumber: 'IT00000000004' }
    const rows = [row('E-1', { state: 'NEW', sender, maybe: { id: 'ours', code: 'TESSUTI-DEMO', name: 'Tessuti Demo', by: 'ORDER', order: 'PO-2026-00007', sure: true, may: false } })]
    // It holds nobody: without an answer this file stays out for them, and nothing of it is counted.
    expect([oursWaits(rows, {}), oursSaid(rows, {}), countOf(rows), newOnes(rows)]).toEqual([false, [], 0, []])
    const no = { IT00000000004: 'NO' } as const
    expect([oursWaits(rows, no), oursSaid(rows, no), countOf(rows, no)]).toEqual([false, [{ key: 'E-1', partyId: null }], 1])
    expect(countOf([...rows, row('E-2')])).toBe(1)
    const page = draw(state({ rows }))
    expect(page).toContain('È un fornitore di tutte le società: il sì lo dice chi lo può cambiare per tutte. Senza risposta questo file resta fuori.')
    expect(page.match(/role="radio"[^>]*disabled=""/g) ?? []).toHaveLength(1)
  })

  it('an order without the name decides nothing: both names stand there, and no answer', () => {
    const sender = { name: 'TRASPORTI DEMO S.R.L.', taxNumber: 'IT00000000004' }
    const rows = [row('C-1', { state: 'NEW', sender, maybe: { id: 'ours', code: 'CONCERIA-DEMO', name: 'Conceria Demo', by: 'ORDER', order: 'PO-2026-00007', sure: false, may: true } })]
    expect(oursWaits(rows, {})).toBe(true)
    const page = draw(state({ rows }))
    for (const text of ['È il nostro “Conceria Demo”?', 'Il file è di “TRASPORTI DEMO S.R.L.” e nomina il nostro ordine PO-2026-00007. Lo fa anche un trasportatore.']) expect(page).toContain(text)
    expect(page).not.toMatch(/aria-checked="true"|viene scritta lì/)
  })

  it('a name alone decides nothing: no answer stands there, and the press waits for one', () => {
    const sender = { name: 'TESSUTI DEMO S.R.L.', taxNumber: 'IT00000000004' }
    for (const [by, words] of [['NAME', 'The name is the same, and here it has no tax number yet.'], ['LIKE', 'The name is nearly the same, and here it has no tax number yet.']] as const) {
      const rows = [row('N-1', { state: 'NEW', sender, maybe: { id: 'ours', code: 'TESSUTI-DEMO', name: 'Tessuti Demo', by, order: null, sure: false, may: true } })]
      expect([oursWaits(rows, {}), oursWaits(rows, { IT00000000004: 'YES' }), oursWaits(rows, { IT00000000004: 'NO' })]).toEqual([true, false, false])
      const page = draw(state({ rows }), 'en')
      for (const text of [words, '| First say if it is our supplier, or somebody else']) expect(page).toContain(text)
      expect(page).not.toMatch(/aria-checked="true"|is written there|A new supplier is added/)
      expect(draw(state({ rows, ours: { IT00000000004: 'YES' } }), 'en')).toContain('The tax number IT00000000004 is written there.')
    }
  })

  it('without the right to see costs no sum stands there, and nothing says that one is missing', () => {
    const html = draw(state({ rows: [row('A-1', { invoices: [invoice('A-1', { amount: undefined })] })] }))
    expect(html).toContain('fattura A-1 del')
    expect(html).not.toContain('€')
  })

  it('with nothing to take there is no press; with no link to the tax office it says so, and where to get the files', () => {
    expect(draw(state({ rows: [row('A-1', { state: 'HERE', invoices: [invoice('A-1', { id: 'x' })] })] }))).toContain('| no press')
    const html = draw(state({ phase: 'pick', noLink: true }))
    expect(html).toContain('Non c’è ancora un collegamento con l’Agenzia delle Entrate.')
    expect(html).toContain('Fatture e Corrispettivi')
    expect(html).toContain('| no press')
  })

  it('a month that is closed asks why, and the press waits for it', () => {
    expect(draw(state({ rows: [row('A-1')], lock: { reason: '' } }), 'en')).not.toContain('| goes')
    expect(draw(state({ rows: [row('A-1')], lock: { reason: 'The accountant asked' } }), 'en')).toContain('Take 1 invoice | goes')
  })

  it('its area takes every file: one of another kind never keeps the others out', () => {
    const page = draw(state({ phase: 'pick' }))
    expect(page).toContain('type="file"')
    expect(page).not.toMatch(/accept="/)
  })
})
