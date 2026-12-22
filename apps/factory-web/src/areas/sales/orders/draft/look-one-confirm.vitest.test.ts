import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { draftAsksYoursOf, requestWaitsOf, type RequestWaitFacts, type RequestWaitMay } from '../record/overview/request-waits'
import { DraftOverview } from './view/DraftOverview'

/**
 * Next round look fault (row 5, PR-5 E6 + PR-3): on a SENT office request Sales saw TWO "Confirm the order…" at 390 px — the band's and one
 * on the Asks & changes row "The order waits for your confirmation". The page offers ONE: the band's (the desktop's). The row still says
 * what waits (and stays the reader's turn: the counts do not move) and points to the band's button in words; it keeps a button only where the
 * band shows another act (the designer's send).
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'orders', ORDER_FLOW_NS]) }, node))
const FACTS: RequestWaitFacts = { status: 'SENT', confirm: true, customerOnHold: false, textOrder: false, priceToSet: false, waitingLines: 1 }
const MAY: RequestWaitMay = { write: true, doors: { hold: true, sheet: true, files: true } }
const record = kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001' } })
const rows = requestWaitsOf(FACTS, MAY)
const base = { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Seed Racing' }, prefix: '/w/SCA', picture: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines', waits: { rows, hrefs: { hold: null, sheet: null, files: '/w/SCA/sales/orders/new?draft=x&tab=files' } } }
/** The buttons whose words are "Confirm the order…" (the DS Button draws a <button>). */
const confirmButtons = (out: string, words: string): number => [...out.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].filter((match) => match[1]!.includes(words)).length

describe('look fault row 5: one Confirm on a Sent request', () => {
  it('the band carries Confirm the order…: the Asks row says what waits, your turn, and where the one Confirm is — no second button', () => {
    for (const confirm of [{ held: null, onOpen: () => undefined }, { held: null, onOpen: () => undefined, inBand: true }]) {
      const out = html(createElement(DraftOverview, { ...base, confirm }))
      expect(out).toContain('The order waits for your confirmation')
      expect(out).toContain('your turn')
      expect(out).toContain('Confirm the order… is at the top of the page')
      expect(confirmButtons(out, 'Confirm the order…')).toBe(0)
    }
    const italian = html(createElement(DraftOverview, { ...base, confirm: { held: null, onOpen: () => undefined, inBand: true } }), 'it')
    expect(italian).toContain('Conferma l’ordine… è in cima alla pagina')
    expect(confirmButtons(italian, 'Conferma l’ordine…')).toBe(0)
  })

  it('the row stays the reader\'s turn: the counts of the card, the list row and the phone card do not move', () => {
    expect(rows.map((row) => [row.kind, row.door, row.mine])).toEqual([
      ['CONFIRM', 'confirm', true],
      ['LINES_WAIT', 'files', false],
    ])
    expect(draftAsksYoursOf(rows)).toBe(1)
    expect(html(createElement(DraftOverview, { ...base, confirm: { held: null, onOpen: () => undefined } }))).toContain('1 thing is your turn')
  })

  it('where the band shows another act (the designer\'s send), the row keeps the page\'s one Confirm', () => {
    const out = html(createElement(DraftOverview, { ...base, confirm: { held: null, onOpen: () => undefined, inBand: false } }))
    expect(confirmButtons(out, 'Confirm the order…')).toBe(1)
    expect(out).not.toContain('is at the top of the page')
  })

  it('the page tells the Overview whether the band carries Confirm (the band\'s own rule: Confirm unless the designer sends)', () => {
    const view = read('./view/OfficeDraftView.tsx')
    expect(view).toContain('const confirmInBand = confirmable && !(designerSends && model.design?.send)')
    expect(view).toContain('confirm={confirmable ? { held: confirmHeld, onOpen: () => actions?.confirm?.onOpen?.(), inBand: confirmInBand } : null}')
    expect(view).toContain('primary: designerSends && model.design?.send ? (')
    // designerSends is known before the Overview is drawn.
    expect(view.indexOf('const designerSends =')).toBeLessThan(view.indexOf('const body = model.picture ? ('))
  })

  it('the pointer\'s words are in English and Italian', () => {
    for (const locale of LOCALES) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['lm.draft.confirmAtTop'], locale).toBeTruthy()
  })
})
