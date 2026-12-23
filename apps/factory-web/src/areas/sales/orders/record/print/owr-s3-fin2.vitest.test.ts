import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { designScreen as startScreen } from './fixtures'
import { againDoneOf, startPiecesOf } from './model'
import { againSchema } from './api'
import { PrintStartReady, type PrintStartViewModel } from './view/PrintStartView'

/**
 * owr-s3-fin2 — the finish audit 2026-12-03 (OFFICE-ORDERS.md) rows 48 and 53 of lane S3: after "Print and start the work" the order opens
 * on Production and says where the baskets start (prototype app.js:166); a piece with no page that prints stays in the window with
 * "code on the basket card only", and the code rule says it (office.js:163-164). Made-up data (./fixtures.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const modelOf = (id: string): PrintStartViewModel => startScreen.cases.find((item) => item.id === id)!.model
const body = (model: PrintStartViewModel, locale: 'en' | 'it' = 'en'): string => render(createElement(PrintStartReady, { preview: model.preview!, model }), locale)
const NO_PAGE = { salesOrderLineId: 'line-3', label: 'Patch', fileId: null, pageCount: null, placed: false, contentType: null, measurement: null, workOrderNumber: null, codeNumber: 'SO-2026-0101-3', picture: null }

describe('owr-s3-fin2 row 53 (office.js:163-164): a piece with no page keeps its code on the basket card, and the window says so', () => {
  const ready = modelOf('ready')
  const withNoPage: PrintStartViewModel = {
    ...ready,
    preview: { ...ready.preview!, pages: [...ready.preview!.pages, NO_PAGE] },
    pieces: [...ready.pieces, { ...startPiecesOf([NO_PAGE])[0]!, pictureDrawn: null, pages: [] }],
  }

  it('the piece stands with "0 of 0 pages · code on the basket card only"; the note adds the design\'s sentence before the loose-sheet one', () => {
    const text = textOf(body(withNoPage))
    expect(text).toContain('Patch 0 of 0 pages · code on the basket card only')
    expect(text).toContain('Each piece keeps the scan code on one printed page at least. A piece with no page that prints keeps its code on the basket card. Each loose sheet carries the code')
    expect(textOf(body(withNoPage, 'it'))).toContain('codice su solo il cartellino del cesto')
  })

  it('every piece has a page: neither words', () => {
    const text = textOf(body(ready))
    expect(text).not.toContain('the basket card only')
    expect(text).not.toContain('A piece with no page that prints')
  })
})

describe('owr-s3-fin2 row 48 (app.js:166): after the first print the order opens on Production and says where the baskets start', () => {
  it('the window names the first department of each line\'s route once, and hands it to the page when its print sheet closes', () => {
    const window = source('./PrintStartWindow.tsx')
    expect(window).toContain("const lines = preview ? (preview.baskets.lines.length > 0 ? preview.baskets.lines.map((line) => line.salesOrderLineId) : preview.pages.map((page) => page.salesOrderLineId)) : []")
    expect(window).toContain('const no = routes.get(lineId)?.[0]')
    expect(window).toContain("onStarted?.({ departments: startsAt, cards: preview?.basketsAtPrint === true })\n          onClose()")
    expect(source('../band/ActWindows.tsx')).toContain('onStarted={onPrintStarted}')
    expect(source('../view/OrderRecordView.tsx')).toContain('onPrintStarted={actions?.onPrintStarted}')
  })

  it('from the scan code window the print stands in its place, above every window; "Printed … Undo" is said once, whoever closes the window', () => {
    const place = source('./PlaceScanCodeWindow.tsx')
    expect(place).toContain('open: open && !printing')
    expect(place).toContain('if (printStarted.current) onClose()')
    expect(source('./sheet/print-sheet.css')).toContain('z-index: calc(var(--nds-z-overlay) + 5)')
    const window = source('./PrintStartWindow.tsx')
    expect(window).toContain('useEffect(() => sayIt, [sayIt])')
    expect(window.match(/\bsaid\(\{/g)).toHaveLength(1)
  })

  it('the order page reads again and opens Production (where the reader has it); the message says where the baskets start, with Undo', () => {
    const page = source('../OrderRecord.tsx')
    expect(page).toContain("if (recordTabs(can).includes('production')) router.replace(tabAddress(pathname, window.location.search, 'production', { narrow: narrowNow() }), { scroll: false })")
    // The words, with their way back, are the window's own message: every page that opens it says the same.
    expect(source('./use-print-undo.ts')).toContain("t('start.done.at', { departments })")
    for (const locale of ['en', 'it'] as const) for (const key of ['at', 'plain', 'atCutting', 'undone']) expect(CATALOGUE[locale]['print-start']?.[`start.done.${key}`], `${locale} ${key}`).toBeTruthy()
  })
})

describe('owr-s3-fin2 row 49 (app.js:165): after Print again the office is told what printed, who sees the change, who is told', () => {
  const say = (locale: 'en' | 'it') => (key: string, params?: Record<string, string | number>): string => {
    const words = CATALOGUE[locale]['print-start'] ?? {}
    const count = typeof params?.count === 'number' ? params.count : null
    const text = (count !== null ? words[`${key}_${count === 1 ? 'one' : 'other'}`] : undefined) ?? words[key] ?? key
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
  }

  it('"Printed again: N pages and N basket cards. The scan codes are the same." then the baskets that say the design changed, then the told worker', () => {
    expect(againDoneOf({ pages: 2, cards: 1, changedBaskets: 0, solvedCalls: 0 }, say('en'))).toBe('Printed again: 2 pages and 1 basket card. The scan codes are the same.')
    expect(againDoneOf({ pages: 1, cards: 0, changedBaskets: 3, solvedCalls: 1 }, say('en'))).toBe('Printed again: 1 page and 0 basket cards. The scan codes are the same. 3 baskets on the floor say “The design changed”. The worker who lost the page is told.')
    expect(againDoneOf({ pages: 0, cards: 1, changedBaskets: 1, solvedCalls: 0 }, say('en'))).toContain('1 basket on the floor says “The design changed”.')
    expect(againDoneOf({ pages: 1, cards: 1, changedBaskets: 0, solvedCalls: 1 }, say('it'))).toBe('Stampato di nuovo: 1 pagina e 1 cartellino del cesto. I codici sono gli stessi. Chi ha perso la pagina viene avvisato.')
  })

  it('the window says it when its print sheet closes; an older answer without the counts reads 0', () => {
    expect(source('./PrintAgainWindow.tsx')).toContain("if (done) toast(done, 'success')\n          onClose()")
    expect(againSchema.parse({ printId: 'p', printNo: 2, solvedCalls: 0 })).toEqual({ printId: 'p', printNo: 2, solvedCalls: 0, pages: 0, cards: 0, changedBaskets: 0 })
  })
})
